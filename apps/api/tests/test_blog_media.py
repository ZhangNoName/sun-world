import io
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock, patch

from PIL import Image

from src.modules.blog.media import private_media_root, referenced_images
from src.modules.blog.scheduling import ScheduledPublisher
from src.routers.blog.blog import require_admin
from test_blog_revisions import BlogFixture, article


def sample(fmt="PNG", color="blue"):
    stream = io.BytesIO()
    Image.new("RGB", (4, 2), color).save(stream, format=fmt)
    return stream.getvalue()


class ArticleMediaTests(BlogFixture):
    def setUp(self):
        super().setUp()
        self.client = self.draft_client()
        self.root = self.manager.images.root

    def switch(self, owner):
        self.client.app.dependency_overrides[require_admin] = lambda: {"id": owner}

    def upload(self, data=None, name="庭院.png"):
        return self.client.post("/blogs/media", files={"file": (name, data or sample(), "image/png")})

    def image(self, color="blue"):
        result = self.upload(sample(color=color))
        self.assertEqual(result.status_code, 201, result.text)
        self.assertIn("no-store", result.headers["cache-control"])
        return result.json()["data"]["media_id"]

    def save(self, text, **overrides):
        payload = self.draft(**overrides)
        payload["document"]["content"] = text
        return self.client.put(self.draft_url, json=payload)

    def publish(self, revision):
        return self.client.post(self.draft_url + "/publish", json={"expected_revision": revision})

    def library(self):
        response = self.client.get("/blogs/media")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn("no-store", response.headers["cache-control"])
        return response.json()["data"]

    def test_private_upload_dedup_ownership_deletion_and_repair(self):
        key = self.image()
        self.assertEqual(self.image(), key)
        self.assertEqual(len(list(self.root.iterdir())), 1)
        row, = self.library()
        self.assertFalse(row["published"] or row["in_use"])
        self.assertEqual(row["size"], len(sample()))
        self.assertTrue(row["created_at"].endswith("Z"))
        self.assertNotIn("owner_id", row)
        self.assertNotIn("checksum", row)
        path = "/blogs/media/" + key
        preview = path + "/preview"
        image = self.client.get(preview)
        self.assertEqual(image.content, sample())
        self.assertEqual(image.headers["content-type"], "image/png")
        self.assertEqual(image.headers["x-content-type-options"], "nosniff")
        self.assertIn("no-store", image.headers["cache-control"])
        (self.root / (key + ".png")).unlink()
        self.assertEqual(self.client.get(preview).status_code, 404)
        self.assertEqual(self.image(), key)
        self.assertEqual(self.client.get(preview).content, sample())
        self.switch(8)
        self.assertEqual(self.library(), [])
        self.assertEqual(self.client.get(preview).status_code, 404)
        self.assertEqual(self.client.delete(path).status_code, 404)
        self.assertEqual(self.save(f"![图](/blog-media/{key})").status_code, 422)
        self.assertNotEqual(self.image(), key)
        self.assertEqual(self.client.get("/blogs/1/media/" + key).status_code, 404)
        self.switch(7)
        self.assertEqual(self.client.delete(path).status_code, 200)
        self.assertEqual(self.library(), [])
        self.assertEqual(self.client.get(preview).status_code, 404)
        self.assertFalse((self.root / (key + ".png")).exists())

    def test_formats_validation_limit_and_rollback_cleanup(self):
        for data in [b"not an image", b"<svg/>", b"GIF89a", sample("BMP")]:
            self.assertEqual(self.upload(data).status_code, 422)
        self.assertEqual(self.upload(b"x" * (10 * 1024 * 1024 + 1)).status_code, 413)
        png = sample()
        with patch("src.modules.blog.media.Image.open", side_effect=ValueError("bad image data")):
            self.assertEqual(self.upload(png).status_code, 422)
        self.assertFalse(list(self.root.iterdir()))
        with patch.object(self.manager.db, "execute", side_effect=OSError("test")):
            with self.assertRaises(OSError):
                self.upload()
        self.assertFalse(list(self.root.iterdir()))
        for fmt in ("PNG", "JPEG", "GIF", "WEBP"):
            row = self.upload(sample(fmt), "dir/name.test").json()["data"]
            self.assertEqual(row["media_type"], "image/" + fmt.lower())
            self.assertEqual(row["filename"], "name.test")
        self.assertEqual(len(self.library()), 4)
        first = self.client.get("/blogs/media?offset=0&limit=2").json()["data"]
        second = self.client.get("/blogs/media?offset=2&limit=2").json()["data"]
        self.assertEqual(first + second, self.library())

    def test_only_rendered_images_count_and_removing_last_draft_reference_allows_delete(self):
        key = self.image()
        url = "/blog-media/" + key
        md = f"![图]({url})"
        for example in [f"`{md}`", f"~~~md\n{md}\n~~~", f"[图片]({url})", f"[素材]: {url}", "    " + md]:
            self.assertEqual(referenced_images(example), [])
        for usage in [md, md + " " + md, f"![图][素材]\n\n[素材]: {url}", f"![图](&sol;blog-media&sol;{key})",
                      f"![图](/blog\\-media/{key})", f"| 图 |\n|---|\n| {md} |"]:
            self.assertEqual(referenced_images(usage), [key])
        self.assertEqual(self.save(md).status_code, 200)
        row, = self.library()
        self.assertTrue(row["in_use"])
        self.assertFalse(row["published"])
        self.assertEqual(self.client.delete("/blogs/media/" + key).status_code, 409)
        self.assertEqual(self.save("不再使用", expected_revision=1).status_code, 200)
        self.assertEqual(self.client.delete("/blogs/media/" + key).status_code, 200)

    def test_live_article_only_withdraw_replace_restore_history_and_preserve_references(self):
        first, second = self.image(), self.image("red")
        public = lambda key: self.client.get("/blogs/2/media/" + key)
        text = f"第一版 ![一](/blog-media/{first})"
        self.assertEqual(self.save(text).status_code, 200)
        self.assertEqual(public(first).status_code, 404)
        self.assertEqual(self.publish(1).status_code, 200)
        self.assertEqual(public(first).content, sample())
        self.assertEqual(self.client.get("/blogs/1/media/" + first).status_code, 404)
        self.assertEqual(public(second).status_code, 404)
        self.assertEqual([x["media_id"] for x in self.library() if x["published"]], [first])
        self.switch(8)
        self.assertEqual(self.client.get(f"/blogs/media/{first}/preview").content, sample())
        self.assertEqual(self.client.get(f"/blogs/media/{second}/preview").status_code, 404)
        self.switch(7)
        self.assertEqual(self.save(f"第二版 ![二](/blog-media/{second})", expected_revision=1,
                                   blog_id=2, base_revision=0).status_code, 200)
        self.assertEqual(public(first).status_code, 200)
        self.assertEqual(public(second).status_code, 404)
        self.assertEqual(self.publish(2).status_code, 200)
        self.assertEqual(public(first).status_code, 404)
        self.assertEqual(public(second).content, sample(color="red"))
        self.assertEqual(self.client.delete("/blogs/media/" + first).status_code, 409)
        self.assertTrue(self.manager.change_visibility(2, True, 1))
        self.assertEqual(public(second).status_code, 404)
        self.assertTrue(self.manager.change_visibility(2, False, 2))
        self.assertEqual(public(second).status_code, 200)
        old = self.client.get("/blogs/2/history/0").json()["data"]
        self.assertEqual(old["document"]["content"], text)
        self.assertEqual(self.save(text, expected_revision=2, blog_id=2, base_revision=3).status_code, 200)
        self.assertEqual(self.publish(3).status_code, 200)
        self.assertEqual(public(first).status_code, 200)
        self.assertEqual(public(second).status_code, 404)
        self.bodies.versions.clear()
        self.assertEqual(public(first).status_code, 404)
        self.assertTrue(self.manager.delete_blog(2, 4))
        self.assertEqual(public(first).status_code, 404)

    def test_restore_requires_intact_file_and_rebuilds_the_exact_body_binding(self):
        key = self.image()
        self.save(f"第一版 ![图](/blog-media/{key})")
        self.publish(1)
        self.save(f"第二版 ![图](/blog-media/{key})", expected_revision=1, blog_id=2, base_revision=0)
        self.publish(2)
        self.manager.change_visibility(2, True, 1)
        self.manager.db.execute("DELETE FROM blog_body_media WHERE body_revision=(SELECT body_revision FROM blog WHERE id=2)")
        file = self.root / (key + ".png")
        file.write_bytes(b"X" * len(sample()))
        restore = lambda: self.client.put("/blogs/2/archive", json={"expected_revision": 2, "archived": False})
        failed = restore()
        self.assertEqual(failed.status_code, 422)
        self.assertEqual(failed.json()["detail"]["code"], "BLOG_IMAGE_UNAVAILABLE")
        self.assertIsNone(self.manager.get_blog(2))
        self.assertEqual(self.image(), key)
        self.assertEqual(restore().status_code, 200)
        self.assertEqual(self.client.get("/blogs/2/media/" + key).content, sample())

    def test_legacy_direct_and_scheduled_publications_validate_before_body_write(self):
        key = self.image()
        content = f"![图](/blog-media/{key})"
        self.save(content)
        target = datetime.now(timezone.utc) + timedelta(hours=1)
        with patch("src.routers.blog.blog.scheduler_enabled", return_value=True):
            plan = self.client.put(self.draft_url + "/schedule", json={
                "expected_revision": 1, "scheduled_at": target.isoformat(),
            })
        self.assertEqual(plan.status_code, 200, plan.text)
        (self.root / (key + ".png")).unlink()
        payload = article(content, 1).model_dump(mode="json")
        self.assertEqual(self.client.post("/blogs/", json=payload).status_code, 422)
        self.assertEqual(self.client.put("/blogs/1", json=payload).status_code, 422)
        users = Mock()
        users.get_auth_context.return_value = {"status": 1, "roles": [{"code": "admin"}]}
        self.assertTrue(ScheduledPublisher(self.manager, users, lambda: target).run_once())
        self.assertFalse(self.bodies.versions)
        self.assertIsNone(self.manager.get_blog(2))
        self.assertEqual(self.client.get(self.draft_url).json()["data"]["schedule_error"], "invalid")
        self.assertEqual(self.image(), key)
        self.assertEqual(self.publish(2).status_code, 200)
        self.assertEqual(self.client.get("/blogs/2/media/" + key).content, sample())

    def test_legacy_apis_bind_authorized_images_and_cutover_blocks_reference_changes(self):
        key = self.image()
        content = f"![图](/blog-media/{key})"
        data = article(content, 1).model_dump(mode="json")
        self.switch(8)
        self.assertEqual(self.client.post("/blogs/", json=data).status_code, 422)
        self.switch(7)
        self.assertEqual(self.client.post("/blogs/", json=data).status_code, 201)
        self.assertEqual(self.client.put("/blogs/1", json=data).status_code, 200)
        self.assertEqual(self.client.get("/blogs/1/media/" + key).content, sample())
        self.assertEqual(self.client.get("/blogs/2/media/" + key).content, sample())
        self.assertEqual(self.save(content).status_code, 200)
        with patch.dict(os.environ, {"BLOG_ROLLOUT_LOCK": str(self.root / "unmounted.lock")}):
            self.assertEqual(self.save("removed", expected_revision=1).status_code, 503)
            self.assertEqual(self.client.delete("/blogs/media/" + key).status_code, 503)
            self.assertEqual(self.upload().status_code, 503)
        self.assertEqual(self.client.get(self.draft_url).json()["data"]["revision"], 1)
        self.assertEqual(self.manager.db.fetch_one("SELECT media_id FROM blog_draft_media")["media_id"], key)

    def test_storage_is_outside_both_public_mounts(self):
        config = {"images_dir": "/tmp/public/img", "videos_dir": "/tmp/public/videos"}
        for path in ("/tmp/public/img", "/tmp/public/videos/nested", "/tmp/public"):
            with patch.dict(os.environ, {"BLOG_MEDIA_DIR": path}), self.assertRaises(RuntimeError):
                private_media_root(config)
        with patch.dict(os.environ, {"BLOG_MEDIA_DIR": "/tmp/private"}):
            self.assertEqual(private_media_root(config), Path("/tmp/private").resolve())
