from datetime import datetime, timedelta, timezone
import os
import sqlite3
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.controller.blog_manage import BlogManager
from integration.fixture_blog import Bodies, article
from test_comments import SqliteDb


class BlogDb(SqliteDb):
    """Independent reader/writer connections with real commits and rollbacks."""

    def __init__(self, filename):
        self.conn = sqlite3.connect(filename, check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row

    def unit_of_work(self, *, isolation_level=None):
        self.isolation_level = isolation_level
        return self

    def query(self, sql, params):
        params = tuple(str(value) if isinstance(value, datetime) else value for value in params)
        sql = sql.replace(" FOR UPDATE SKIP LOCKED", "")
        return super().query(sql.replace("INSERT IGNORE", "INSERT OR IGNORE")
                             .replace("NOW()", "CURRENT_TIMESTAMP")
                             .replace("ON DUPLICATE KEY UPDATE media_id=media_id", "ON CONFLICT DO NOTHING")
                             .replace("ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)", "ON CONFLICT DO NOTHING")
                             .replace("ON DUPLICATE KEY UPDATE draft_id = draft_id", "ON CONFLICT DO NOTHING"), params)

    def __enter__(self):
        self.conn.execute("BEGIN IMMEDIATE")
        return self


class BlogFixture(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.filename = Path(self.directory.name) / "articles.db"
        self.bodies = Bodies()
        self.manager = self.connection()
        self.manager.db.conn.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE blog(id INTEGER PRIMARY KEY, title TEXT, abstract TEXT, category INTEGER, author TEXT,
                              is_deleted INTEGER, updated_at TEXT, body_revision CHAR(64), revision INTEGER DEFAULT 0,
                              byte_num INTEGER DEFAULT 0, view_num INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
            CREATE TABLE blog_history(blog_id INTEGER, revision INTEGER, title TEXT, author TEXT, abstract TEXT,
                                      category INTEGER, tag_ids TEXT, body_revision TEXT, updated_at TEXT,
                                      PRIMARY KEY(blog_id, revision));
            CREATE TABLE blog_drafts(owner_id INTEGER, draft_id TEXT, document TEXT, title TEXT DEFAULT '',
                              updated_at TEXT DEFAULT CURRENT_TIMESTAMP, revision INTEGER DEFAULT 0,
                              published_revision INTEGER DEFAULT 0, blog_id INTEGER, base_revision INTEGER,
                              scheduled_at TEXT, scheduled_revision INTEGER, next_attempt_at TEXT,
                              schedule_attempts INTEGER DEFAULT 0, schedule_error TEXT,
                              PRIMARY KEY(owner_id, draft_id));
            CREATE TABLE blog_media(media_id TEXT PRIMARY KEY, owner_id INTEGER, filename TEXT, size INTEGER,
                              media_type TEXT, checksum TEXT, created_at TEXT, UNIQUE(owner_id, checksum));
            CREATE TABLE blog_draft_media(owner_id INTEGER, draft_id TEXT, media_id TEXT,
                              PRIMARY KEY(owner_id,draft_id,media_id));
            CREATE TABLE blog_body_media(blog_id INTEGER, body_revision TEXT, media_id TEXT,
                              PRIMARY KEY(blog_id,body_revision,media_id));
            CREATE TABLE category(id INTEGER PRIMARY KEY, name TEXT UNIQUE);
            CREATE TABLE tag(id INTEGER PRIMARY KEY, name TEXT UNIQUE);
            INSERT INTO category VALUES(1, '技术');
            INSERT INTO tag VALUES(1, '开发'), (2, '博客');
            CREATE TABLE blog_tag(blog_id INTEGER, tag_id INTEGER, PRIMARY KEY(blog_id, tag_id));
            INSERT INTO blog VALUES(1, 'legacy', 'legacy', 1, 'author', 0, CURRENT_TIMESTAMP, NULL, 0, 0, 0, CURRENT_TIMESTAMP);
            ALTER TABLE blog ADD COLUMN archived_at TEXT;
            INSERT INTO blog_tag VALUES(1, 1);
        """)

    def connection(self):
        db = BlogDb(self.filename)
        self.addCleanup(db.conn.close)
        return BlogManager(db, self.bodies, media_root=Path(self.directory.name) / "private")

    def assert_article(self, record, text, tag):
        self.assertEqual((record.title, record.abstract, record.content, record.tag), (text, text, text, [tag]))

    def draft_client(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from src.routers.blog.blog import get_blog_manager, require_admin, router
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_blog_manager] = lambda: self.manager
        app.dependency_overrides[require_admin] = lambda: {"id": 7}
        return TestClient(app)

    draft_url = "/blogs/drafts/21ed5c0f-dfe1-4324-9a20-e6713ea3ab12"

    def draft(self, **overrides):
        return {
            "expected_revision": 0, "blog_id": None, "base_revision": None,
            "document": {"title": "私稿", "author": "作者", "content": "春 天\n🌳",
                         "abstract": "", "category": 1, "tag": [1, 2]},
            **overrides,
        }


class BlogRevisionTests(BlogFixture):
    @unittest.skipIf(os.name == "nt", "production cutover uses Linux file locks")
    def test_cutover_fences_revision_writes_until_rollback_is_disarmed(self):
        import fcntl
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from src.routers.blog.blog import get_blog_manager, require_admin, router

        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_blog_manager] = lambda: self.manager
        app.dependency_overrides[require_admin] = lambda: {"id": 7}
        client = TestClient(app)
        guard = Path(self.directory.name) / "cutover.lock"
        data = article("revision", 2).model_dump(mode="json")

        with patch.dict(os.environ, {"BLOG_ROLLOUT_LOCK": str(guard)}):
            self.assertEqual(client.put("/blogs/1", json=data).status_code, 503)
            with guard.open("wb") as handle:
                fcntl.flock(handle, fcntl.LOCK_EX)
                for write in (lambda: client.post("/blogs/", json=data),
                              lambda: client.put("/blogs/1", json=data)):
                    response = write()
                    self.assertEqual(response.status_code, 503)
                    self.assertEqual(response.headers["Retry-After"], "5")
                self.assertEqual(client.get("/blogs/1").json()["data"]["content"], "legacy")
                self.assertEqual(self.bodies.versions, {})
                self.assertEqual(self.manager.db.fetch_one("SELECT COUNT(*) AS n FROM blog")["n"], 1)
                self.assert_article(self.manager.get_blog(1), "legacy", 1)
            self.assertEqual(client.put("/blogs/1", json=data).status_code, 200)
            self.assertEqual(client.post("/blogs/", json=data).status_code, 201)
            self.assert_article(self.manager.get_blog(1), "revision", 2)

    def test_failure_on_either_store_preserves_legacy_article_until_retry_commits(self):
        manager = self.manager
        revised = article("revision", 2)
        with patch.object(self.bodies, "update_one", side_effect=OSError("mongo unavailable")):
            with self.assertRaises(OSError):
                manager.update_blog(1, revised)
            with self.assertRaises(OSError):
                manager.add_blog(revised)
        self.assertEqual(manager.db.fetch_one("SELECT COUNT(*) AS n FROM blog")["n"], 1)
        self.assert_article(manager.get_blog(1), "legacy", 1)
        with patch.object(manager.db, "commit", side_effect=OSError("SQL commit failed")):
            with self.assertRaises(OSError):
                manager.update_blog(1, revised)
        self.assert_article(manager.get_blog(1), "legacy", 1)
        self.assertFalse(manager.db.fetch_all("SELECT * FROM blog_history"))
        self.assertTrue(manager.update_blog(1, revised))
        self.assert_article(manager.get_blog(1), "revision", 2)
        self.assertEqual(len(self.bodies.versions), 2)
        self.assertFalse(manager.update_blog(404, revised))
        created = manager.add_blog(revised)
        self.assert_article(manager.get_blog(created), "revision", 2)

    def test_concurrent_edits_and_in_flight_reads_return_whole_revisions(self):
        first, second = self.connection(), self.connection()
        staged = {name: threading.Event() for name in ("first", "second")}
        proceed = {name: threading.Event() for name in staged}
        reading, finish_read = threading.Event(), threading.Event()
        write = self.bodies.update_one
        read = self.bodies.find_one

        def pause_stage(lookup, mutation, **kwargs):
            name = mutation["$setOnInsert"]["content"]
            write(lookup, mutation, **kwargs)
            if name == "legacy":
                return
            staged[name].set()
            self.assertTrue(proceed[name].wait(5))

        def pause_read(*args):
            reading.set()
            self.assertTrue(finish_read.wait(5))
            return read(*args)

        with ThreadPoolExecutor(max_workers=3) as pool, patch.object(self.bodies, "update_one", pause_stage):
            try:
                a = pool.submit(first.update_blog, 1, article("first", 2))
                self.assertTrue(staged["first"].wait(5))
                b = pool.submit(second.update_blog, 1, article("second", 3))
                self.assert_article(self.manager.get_blog(1), "legacy", 1)
                proceed["first"].set()
                self.assertTrue(a.result(5))
                self.assertTrue(staged["second"].wait(5))
                with patch.object(self.bodies, "find_one", pause_read):
                    old_read = pool.submit(self.manager.get_blog, 1)
                    self.assertTrue(reading.wait(5))
                    proceed["second"].set()
                    self.assertTrue(b.result(5))
                    finish_read.set()
                    self.assert_article(old_read.result(5), "first", 2)
                self.assert_article(self.manager.get_blog(1), "second", 3)
            finally:
                for event in (*proceed.values(), finish_read):
                    event.set()

    def test_public_history_restores_a_private_copy_and_preserves_counters(self):
        client = self.draft_client()
        self.assertTrue(self.manager.update_blog(1, article("next", 2)))
        changed = article("next", 1).model_copy(update={"title": "changed title"})
        self.assertTrue(self.manager.update_blog(1, changed))
        self.assertTrue(self.manager.record_view(1))
        history = "/blogs/1/history"
        first = client.get(history + "?limit=1")
        self.assertEqual(first.headers["cache-control"], "private, no-store")
        self.assertEqual(first.json()["data"][0]["revision"], 1)
        self.assertNotIn("document", first.json()["data"][0])
        self.assertEqual([r["revision"] for r in client.get(history + "?before=1").json()["data"]], [0])
        snapshot = client.get(history + "/0").json()["data"]
        self.assertEqual(snapshot["current_revision"], 2)
        self.assertEqual(snapshot["document"]["content"], "legacy")
        self.assertEqual(snapshot["document"]["tag"], [1])
        previous = client.get(history + "/1").json()["data"]["document"]
        self.assertEqual((previous["content"], previous["tag"]), ("next", [2]))
        self.assertEqual(client.get(history + "/2").status_code, 404)
        payload = self.draft(blog_id=1,base_revision=2,document=snapshot["document"])
        self.assertEqual(client.put(self.draft_url, json=payload).status_code, 200)
        self.assertEqual(self.manager.get_blog(1).title, "changed title")
        for _ in range(2):
            result = client.post(self.draft_url + "/publish", json={"expected_revision": 1})
            self.assertEqual(result.json()["data"]["base_revision"], 3)
        self.assert_article(self.manager.get_blog(1), "legacy", 1)
        self.assertEqual(self.manager.get_blog(1).view_num, 1)
        self.assertEqual([r["revision"] for r in client.get(history).json()["data"]], [2, 1, 0])
        self.manager.delete_blog("1")
        self.assertEqual(client.get(history).json()["data"], [])
        self.assertEqual(client.get(history + "/0").status_code, 404)

    def test_private_metadata_becomes_public_only_with_the_article(self):
        client = self.draft_client()
        url = self.draft_url
        payload = self.draft()
        payload["document"].update(category=None, tag=[], new_category=" 随笔 ", new_tags=["生活"])
        self.assertEqual(client.put(url, json=payload).status_code, 200)
        self.assertFalse(self.manager.db.fetch_one("SELECT id FROM tag WHERE name='生活'"))
        self.assertFalse(self.manager.db.fetch_one("SELECT id FROM category WHERE name='随笔'"))
        result = client.post(url + "/publish", json={"expected_revision": 1}).json()["data"]
        self.assertEqual(result["tag"], [3])
        self.assertEqual(result["category"], 2)
        self.assertEqual(result, client.post(url + "/publish", json={"expected_revision": 1}).json()["data"])
        doc = client.get(url).json()["data"]["document"]
        self.assertEqual((doc["tag"], doc["category"], doc["new_tags"], doc["new_category"]), ([3], 2, [], None))

    def test_private_save_public_visibility_and_publish_receipt(self):
        from src.core.auth import Principal
        from src.modules.blog.public import create_public_tools
        from src.modules.blog.tools import BlogPublicNotFound
        from src.routers.blog.blog import require_admin
        client = self.draft_client()
        url = self.draft_url
        first = client.put(url, json=self.draft())
        self.assertEqual(first.json()["data"]["revision"], 1)
        self.assertIn("no-store", first.headers["cache-control"])
        self.assertEqual(first.json(), client.put(url, json=self.draft()).json())
        self.assertEqual(len(client.get("/blogs/drafts").json()["data"]), 1)
        self.assertFalse(self.bodies.versions)
        client.app.dependency_overrides[require_admin] = lambda: {"id": 8}
        self.assertEqual(client.get("/blogs/drafts").json()["data"], [])
        self.assertEqual(client.get(url).status_code, 404)
        self.assertEqual(client.post(url + "/publish", json={"expected_revision": 1}).status_code, 404)
        del client.app.dependency_overrides[require_admin]
        self.assertNotIn("私稿", client.get("/blogs/").text)
        self.assertIsNone(client.get("/blogs/2").json()["data"])
        self.assertEqual(client.get("/blogs/2/document").status_code, 404)
        self.assertNotIn("/blog/2", client.get("/blogs/public/sitemap.xml").text)
        tools = create_public_tools(self.manager.db, self.bodies)
        with self.assertRaises(BlogPublicNotFound):
            tools.read_public(Principal(), {"article_id": 2})
        self.assertFalse(tools.search_public(Principal(), {"query": "私稿"}).items)
        client.app.dependency_overrides[require_admin] = lambda: {"id": 7}
        post = lambda: client.post(url + "/publish", json={"expected_revision": 1})
        published = post().json()["data"]
        self.assertEqual(published["blog_id"], 2)
        self.assertEqual(published, post().json()["data"])
        self.assertNotIn("document", published)
        self.assertFalse(client.get("/blogs/drafts").json()["data"])
        self.assertEqual(client.get("/blogs/").json()["data"]["total"], 2)
        self.assertIn("私稿", client.get("/blogs/2/document").text)
        self.assertEqual(self.manager.get_blog(2).byte_num, 3)
        self.assertEqual(self.manager.get_blog(2).author, "作者")
        change = self.draft(expected_revision=1, blog_id=2, base_revision=0)
        change["document"]["content"] = "第二稿"
        self.assertEqual(client.put(url, json=change).json()["data"]["revision"], 2)
        self.assertEqual(post().status_code, 409)
        self.assertNotIn("第二稿", client.get("/blogs/2/document").text)
        self.assertEqual(tools.read_public(Principal(), {"article_id": 2}).content, "春 天\n🌳")
        updated = client.post(url + "/publish", json={"expected_revision": 2}).json()["data"]
        self.assertEqual((updated["blog_id"], updated["base_revision"]), (2, 1))
        self.assertEqual(self.manager.get_blog(2).content, "第二稿")
        change["expected_revision"] = 2
        self.assertEqual(client.put(url, json=change).status_code, 409)
        self.assertFalse(client.get("/blogs/drafts").json()["data"])
        self.assertEqual(client.get("/blogs/").json()["data"]["total"], 2)

    def test_incomplete_draft_publish_and_version_conflicts_preserve_both_copies(self):
        client = self.draft_client()
        url = self.draft_url
        request = self.draft(blog_id=1, base_revision=0)
        request["document"].update(content="  ", category=None)
        self.assertEqual(client.put(url, json=request).status_code, 200)
        self.assertEqual(client.post(url + "/publish", json={"expected_revision": 1}).status_code, 422)
        request["document"].update(content="保留手稿", category=1)
        self.assertEqual(client.put(url, json=request).status_code, 409)
        request["expected_revision"] = 1
        self.assertEqual(client.put(url, json=request).status_code, 200)
        other_window = article("legacy", 2).model_dump(mode="json")
        other_window.update(title="仅改标题和标签", expected_revision=0)
        self.assertEqual(client.put("/blogs/1", json=other_window).status_code, 200)
        self.assertEqual(client.put("/blogs/1", json=other_window).status_code, 409)
        self.assertEqual(client.post(url + "/publish", json={"expected_revision": 2}).status_code, 409)
        self.assertEqual(client.get(url).json()["data"]["document"]["content"], "保留手稿")
        self.assertEqual(self.manager.get_blog(1).title, "仅改标题和标签")
        self.assertEqual(self.manager.get_blog(1).tag, [2])
        self.assertEqual(self.manager.get_blog(1).revision, 1)

    def test_concurrent_publication_and_interrupted_commit(self):
        from src.modules.blog.drafts import BlogDrafts
        from src.type.blog_type import DraftSave
        draft_id = self.draft_url.split("/")[-1]
        drafts = BlogDrafts(self.manager, 7)
        drafts.save(draft_id, DraftSave(**self.draft()))
        with patch.object(self.manager.db, "commit", side_effect=OSError("SQL unavailable")):
            with self.assertRaises(OSError):
                drafts.publish(draft_id, 1)
        self.assertIsNone(self.manager.get_blog(2))
        self.assertEqual(drafts.get(draft_id).published_revision, 0)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = [pool.submit(BlogDrafts(self.connection(), 7).publish, draft_id, 1) for _ in range(2)]
            self.assertEqual([f.result(3).blog_id for f in results], [2, 2])
        self.assertIsNone(self.manager.get_blog(3))

    def test_category_tag_and_search_filter_the_entire_result_before_pagination(self):
        client = self.draft_client()
        for i, (category, tags) in enumerate([(1, [1, 2]), (1, [2]), (2, [1, 2]), (1, [1, 2])]):
            self.manager.add_blog(article("post" + str(i), 1).model_copy(update={"category": category, "tag": tags}))
        query = {"categoryId": 1, "tagId": 1, "keyword": "post", "pageSize": 1, "sortOrder": "asc"}
        for page, expected in [(1, 2), (2, 5)]:
            data = client.get("/blogs/", params={**query, "page":page}).json()["data"]
            self.assertEqual(data["total"], 2)
            self.assertEqual([(item["id"], item["tag"]) for item in data["list"]], [(expected, [1, 2])])
        self.manager.delete_blog("5")
        self.assertEqual(client.get("/blogs/", params=query).json()["data"]["total"], 1)
        self.assertEqual(client.get("/blogs/?categoryId=2&tagId=1").json()["data"]["total"], 1)
        self.assertEqual(client.get("/blogs/?tagId=999").json()["data"]["total"], 0)
        self.assertEqual(client.get("/blogs/?categoryId=0").status_code, 422)

    def test_view_events_and_totals_only_count_readable_articles(self):
        from src.controller.base_manage import BaseManager
        base = BaseManager(self.manager.db, self.bodies)
        client = self.draft_client()
        client.get("/blogs/1")
        client.get("/blogs/1/document")
        self.assertEqual(base.get_base_info().total_view_num, 0)
        self.assertEqual(client.post("/blogs/1/views").json()["code"], 1)
        self.assertEqual(self.manager.get_blog(1).revision, 0)
        self.manager.add_blog(article("正文", 1))
        self.assertTrue(self.manager.record_view(2))
        self.assertEqual(base.get_base_info().total_view_num, 2)
        self.manager.delete_blog("1")
        self.assertFalse(self.manager.record_view(1))
        self.assertEqual(base.get_base_info().blog_count, 1)
        self.assertEqual(base.get_base_info().total_view_num, 1)
        self.bodies.versions.clear()
        self.assertFalse(self.manager.record_view(2))
        self.assertEqual(base.get_base_info().blog_count, 0)
        with patch.object(self.manager.db, "fetch_all", side_effect=OSError("SQL unavailable")):
            with self.assertRaises(OSError):
                base.get_base_info()

    def test_archive_hides_all_public_reads_restore_preserves_identity_and_delete_is_final(self):
        from src.core.auth import Principal
        from src.modules.blog.public import create_public_tools, visible_totals
        from src.modules.blog.tools import BlogPublicNotFound
        client = self.draft_client()
        archive = lambda state, rev: client.put("/blogs/1/archive", json={"archived": state, "expected_revision": rev})
        client.post("/blogs/1/views")
        self.assertEqual(archive(True, 0).status_code, 200)
        self.assertEqual(archive(True, 1).status_code, 409)
        self.assertEqual(client.get("/blogs/").json()["data"]["total"], 0)
        self.assertIsNone(client.get("/blogs/1").json()["data"])
        self.assertEqual(client.get("/blogs/1/document").status_code, 404)
        self.assertEqual(client.get("/blogs/1/visibility").status_code, 403)
        self.assertNotIn("/blog/1", client.get("/blogs/public/sitemap.xml").text)
        self.assertFalse(self.manager.record_view(1))
        self.assertEqual(visible_totals(self.manager.db, self.bodies), (0, 0))
        with self.assertRaises(BlogPublicNotFound):
            create_public_tools(self.manager.db, self.bodies).read_public(Principal(), {"article_id": 1})
        hidden = client.get("/blogs/archived?keyword=leg&categoryId=1&tagId=1")
        self.assertIn("no-store", hidden.headers["cache-control"])
        row = hidden.json()["data"]["list"][0]
        self.assertEqual((row["id"], row["revision"], row["tag"]), (1, 1, [1]))
        self.assertTrue(row["archived_at"].endswith("Z"))
        self.assertEqual(archive(False, 0).status_code, 409)
        self.assertEqual(archive(False, 1).status_code, 200)
        self.assertEqual(visible_totals(self.manager.db, self.bodies), (1, 1))
        self.assert_article(self.manager.get_blog(1), "legacy", 1)
        self.assertEqual(client.delete("/blogs/1").status_code, 422)
        self.assertEqual(client.delete("/blogs/1?expected_revision=1").status_code, 409)
        self.assertEqual(archive(True, 2).status_code, 200)
        self.assertEqual(client.delete("/blogs/1?expected_revision=3").status_code, 200)
        self.assertEqual(archive(False, 4).status_code, 404)
        self.assertEqual(client.get("/blogs/archived").json()["data"]["total"], 0)

    def test_receipt_reflects_archive_and_restore_checks_body_integrity(self):
        client = self.draft_client()
        client.put(self.draft_url, json=self.draft())
        publish = lambda: client.post(self.draft_url + "/publish", json={"expected_revision": 1}).json()["data"]
        self.assertEqual(publish()["publication_state"], "current")
        self.assertTrue(self.manager.change_visibility(2, True, 0))
        self.assertEqual(publish()["publication_state"], "archived")
        with patch.object(self.bodies, "find_one", return_value={"content": "other"}):
            self.assertEqual(client.put("/blogs/2/archive", json={
                "archived": False, "expected_revision": 1,
            }).status_code, 422)
        self.assertIsNone(self.manager.get_blog(2))
        self.assertTrue(self.manager.change_visibility(2, False, 1))
        self.assertEqual(publish()["publication_state"], "changed")
        self.assertTrue(self.manager.delete_blog(2, 2))
        self.assertEqual(publish()["publication_state"], "deleted")

    def _plan(self, data=None):
        from src.modules.blog.scheduling import ScheduledPublisher
        from unittest.mock import Mock
        self.client = self.draft_client()
        self.target = datetime.now(timezone.utc) + timedelta(hours=1)
        self.now = self.target - timedelta(seconds=1)
        self.admin = {"status": 1, "roles": [{"code": "Admin"}]}
        self.users = Mock()
        self.users.get_auth_context.return_value = self.admin
        self.worker = ScheduledPublisher(self.manager, self.users, lambda: self.now)
        self.schedule_url = self.draft_url + "/schedule"
        self.client.put(self.draft_url, json=data or self.draft())
        self.plan = {"scheduled_at": self.target.astimezone(timezone(timedelta(hours=8))).isoformat(),
                     "expected_revision": 1}
        with patch("src.routers.blog.blog.scheduler_enabled", return_value=True):
            result = self.client.put(self.schedule_url, json=self.plan)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["data"]["revision"], 2)
        self.get_draft = lambda: self.client.get(self.draft_url).json()["data"]

    def test_schedule_requires_live_worker_valid_future_time_and_explicit_cancel(self):
        client = self.draft_client()
        client.put(self.draft_url, json=self.draft())
        url = self.draft_url + "/schedule"
        plan = {"scheduled_at": "2099-04-02T00:00:00Z", "expected_revision": 1}
        self.assertFalse(client.get("/blogs/scheduling").json()["data"])
        self.assertEqual(client.put(url, json=plan).status_code, 503)
        with patch("src.routers.blog.blog.scheduler_enabled", return_value=True):
            for timestamp in ["2099-02-03T00:00", "2020-04-02T00:00Z"]:
                self.assertEqual(client.put(url, json={**plan, "scheduled_at": timestamp}).status_code, 422)
        self._plan()
        self.assertEqual(client.put(self.draft_url, json=self.draft(expected_revision=2)).status_code, 409)
        with patch("src.routers.blog.blog.scheduler_enabled", return_value=True):
            self.assertEqual(client.put(url, json=plan).status_code, 409)
            self.assertEqual(client.put(url, json={**plan, "expected_revision": 2}).status_code, 200)
        self.assertEqual(client.put(url, json={"expected_revision": 3}).status_code, 422)
        self.assertEqual(client.put(url, json={"expected_revision": 3, "scheduled_at": None}).status_code, 200)
        self.assertIsNone(self.get_draft()["scheduled_at"])
        self.now = self.target + timedelta(days=40000)
        self.assertFalse(self.worker.run_once())
        self.assertIsNone(self.manager.get_blog(2))

    def test_scheduler_respects_deadline_rollout_lock_and_manual_retry(self):
        self._plan()
        self.assertFalse(self.worker.run_once())
        pending = self.client.get("/blogs/drafts").json()["data"][0]
        self.assertEqual(datetime.fromisoformat(pending["scheduled_at"]), self.target)
        self.assertNotIn("document", pending)
        self.now = self.target
        lock = Path(self.directory.name) / "no.lock"
        with patch.dict(os.environ, {"BLOG_ROLLOUT_LOCK": str(lock)}):
            self.assertFalse(self.worker.run_once())
            if os.name != "nt":
                import fcntl
                with lock.open("wb") as handle:
                    fcntl.flock(handle, fcntl.LOCK_EX)
                    self.assertFalse(self.worker.run_once())
                    self.assertEqual(self.client.put(self.schedule_url, json={
                        "expected_revision": 2, "scheduled_at": None,
                    }).status_code, 503)
        self.assertEqual(self.get_draft()["schedule_attempts"], 0)
        self.assertTrue(self.worker.run_once())
        self.assertFalse(self.worker.run_once())
        self.assertEqual(self.client.get("/blogs/drafts").json()["data"], [])
        self.assertEqual(self.get_draft()["published_revision"], 2)
        self.assertIsNone(self.get_draft()["scheduled_at"])
        self.assertEqual(self.client.post(self.draft_url + "/publish", json={
            "expected_revision": 2,
        }).json()["data"]["blog_id"], 2)
        self.assertIsNone(self.manager.get_blog(3))
        self.assertEqual(self.manager.get_blog(2).content, self.draft()["document"]["content"])

    def test_schedule_refuses_legacy_edits_and_never_overwrites_changed_public_version(self):
        self._plan(self.draft(blog_id=1, base_revision=0))
        self.manager.update_blog(1, article("later", 2))
        self.now = self.target
        self.assertTrue(self.worker.run_once())
        self.assertEqual(self.get_draft()["schedule_error"], "conflict")
        self.assertIsNone(self.get_draft()["scheduled_at"])
        self.assert_article(self.manager.get_blog(1), "later", 2)
        self.assertEqual(self.get_draft()["publication_state"], "changed")

    def test_legacy_edit_after_scheduling_cannot_publish_unconfirmed_revision(self):
        self._plan()
        self.manager.db.execute("UPDATE blog_drafts SET revision = 3")
        self.now = self.target
        self.assertTrue(self.worker.run_once())
        self.assertIsNone(self.manager.get_blog(2))
        self.assertEqual(self.get_draft()["schedule_error"], "conflict")
        self.assertFalse(self.worker.run_once())

    def test_scheduled_article_unavailable_after_archiving(self):
        self._plan(self.draft(blog_id=1, base_revision=0))
        self.manager.change_visibility(1, True, 0)
        self.now = self.target
        self.assertTrue(self.worker.run_once())
        self.assertEqual(self.get_draft()["schedule_error"], "unavailable")
        self.assertEqual(self.get_draft()["publication_state"], "archived")
        self.assertIsNone(self.manager.get_blog(1))

    def test_early_manual_publish_clears_deadline(self):
        self._plan()
        self.assertEqual(self.client.post(self.draft_url + "/publish", json={"expected_revision": 2}).status_code, 200)
        self.now = self.target
        self.assertFalse(self.worker.run_once())
        self.assertIsNone(self.get_draft()["scheduled_at"])

    def test_permission_loss_before_commit_rolls_back_new_category_and_preserves_draft(self):
        data = self.draft()
        data["document"].update(category=None, new_category="私有分类")
        self._plan(data)
        self.users.get_auth_context.side_effect = [self.admin, {"roles": [], "status": 1}]
        self.now = self.target
        self.assertTrue(self.worker.run_once())
        self.assertFalse(self.worker.run_once())
        self.assertIsNone(self.manager.get_blog(2))
        self.assertEqual(self.manager.db.fetch_all("SELECT name FROM category"), [{"name": "技术"}])
        self.assertEqual(self.get_draft()["schedule_error"], "permission")
        self.assertEqual(self.get_draft()["document"]["new_category"], "私有分类")

    def test_storage_retries_are_bounded_and_failure_cannot_overwrite_later_cancellation(self):
        self._plan()
        self.now = self.target
        item = self.manager.db.fetch_one("SELECT * FROM blog_drafts")
        with patch.object(self.bodies, "update_one", side_effect=OSError("private diagnostic")):
            for delay in (30, 120):
                self.assertTrue(self.worker.run_once())
                self.assertFalse(self.worker.run_once())
                self.now += timedelta(seconds=delay)
                self.assertEqual(datetime.fromisoformat(self.get_draft()["next_attempt_at"]), self.now)
            self.assertTrue(self.worker.run_once())
        self.worker._record_failure(item, "storage")
        result = self.get_draft()
        self.assertEqual(result["schedule_attempts"], 3)
        self.assertEqual(result["schedule_error"], "storage")
        self.assertIsNone(result["scheduled_at"])
        self.assertNotIn("private diagnostic", str(result))
        self.assertFalse(self.worker.run_once())
        self.assertIsNone(self.manager.get_blog(2))

    def test_invalid_metadata_and_disabled_owner_keep_content_private(self):
        self._plan()
        self.now = self.target
        self.users.get_auth_context.return_value = {"status": 0, "roles": [{"code": "admin"}]}
        self.assertTrue(self.worker.run_once())
        self.assertEqual(self.get_draft()["schedule_error"], "permission")
        self.assertIsNone(self.manager.get_blog(2))
        self.manager.db.execute("DELETE FROM tag WHERE id=2")
        with patch("src.routers.blog.blog.scheduler_enabled", return_value=True):
            result = self.client.put(self.schedule_url, json={**self.plan, "expected_revision": 2})
        self.assertEqual(result.status_code, 422)
        self.assertEqual(self.get_draft()["document"], self.draft()["document"] | {"new_category": None, "new_tags": []})


class SchedulerLifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def test_opt_in_only_and_shutdown_waits_for_the_current_attempt(self):
        import asyncio
        from types import SimpleNamespace
        from src.modules.blog.scheduling import ScheduledPublisher, publication_scheduler
        app = SimpleNamespace(state=SimpleNamespace())
        with patch.dict(os.environ, {"BLOG_SCHEDULER_ENABLED": "0"}):
            async with publication_scheduler(app):
                self.assertFalse(app.state.blog_scheduler_enabled)

        app.blog, app.user = object(), object()
        entered, release, finished = threading.Event(), threading.Event(), threading.Event()

        def attempt():
            entered.set()
            release.wait(5)
            finished.set()
            return True

        async def exit_after_start():
            async with publication_scheduler(app):
                self.assertTrue(app.state.blog_scheduler_enabled)
                self.assertTrue(await asyncio.to_thread(entered.wait, 3))

        with patch.dict(os.environ, {"BLOG_SCHEDULER_ENABLED": "1"}), patch.object(
            ScheduledPublisher, "run_once", side_effect=attempt,
        ) as run:
            task = asyncio.create_task(exit_after_start())
            try:
                self.assertTrue(await asyncio.to_thread(entered.wait, 3))
                self.assertFalse(task.done())
            finally:
                release.set()
            await asyncio.wait_for(task, 3)
            self.assertTrue(finished.is_set())
            self.assertFalse(app.state.blog_scheduler_enabled)
            run.assert_called_once()
