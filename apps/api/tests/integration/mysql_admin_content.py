"""Run in the socket-only disposable MySQL harness."""
import threading
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from fastapi import HTTPException

from fixture_blog import Bodies
from src.database.mysql.schema_migration import MYSQL_SCHEMA, apply_plan, build_create_table_sql, build_plan
from src.modules.blog.public import recent_publications
from src.modules.comments.repository import CommentRepository


def upgrade(case):
    old_comments, old_blog = MYSQL_SCHEMA["blog_comments"], MYSQL_SCHEMA["blog"]
    schema = {"content_old_comments": old_comments, "content_old_articles": old_blog}
    case.pool.execute(build_create_table_sql("content_old_comments", {
        **old_comments, "columns": [c for c in old_comments["columns"] if c["name"] != "review_version"],
    }))
    case.pool.execute(build_create_table_sql("content_old_articles", {
        **old_blog, "indexes": [k for k in old_blog["indexes"] if "idx_blog_publications" not in k],
    }))
    case.pool.execute("INSERT INTO content_old_comments(blog_id,user_id,author_name,content,status) "
                      "VALUES(1,1,'reader','test','approved')")
    case.pool.execute("INSERT INTO content_old_articles(title,comment_num) VALUES('a',1)")
    with case.pool._create_connection() as conn:
        plan, issues = build_plan(conn, case.database, schema)
        case.assertEqual(issues, [])
        case.assertEqual(len(plan), 2)
        apply_plan(conn, plan)
        case.assertEqual(build_plan(conn, case.database, schema), ([], []))
    case.assertEqual(case.pool.fetch_one("SELECT status, review_version FROM content_old_comments"),
                     {"status": "approved", "review_version": 0})
    case.assertEqual(case.pool.fetch_one("SELECT comment_num FROM content_old_articles")["comment_num"], 1)


def review_race(case):
    db = case.pool
    db.execute("INSERT INTO blog(id,title) VALUES(1,'legacy')")
    bodies = Bodies()
    service = CommentRepository(db, bodies)
    start = threading.Barrier(2)
    comment = service.create(1, 1, "reader", "text")

    def decide(status, staff):
        start.wait(timeout=5)
        try:
            item, changed = service.review(comment.id, status, staff, 0)
            return item.status, changed
        except HTTPException as exc:
            return exc.status_code, False

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [pool.submit(decide, status, staff) for status, staff in (("approved", 7), ("rejected", 8))]
        decisions = [f.result(timeout=8) for f in results]
    case.assertIn((409, False), decisions)
    saved = db.fetch_one("SELECT status, reviewed_by, review_version FROM blog_comments")
    winner = saved["status"]
    case.assertIn((winner, True), decisions)
    case.assertEqual(saved["review_version"], 1)
    case.assertEqual(saved["reviewed_by"], 7 if winner == "approved" else 8)
    case.assertEqual(db.fetch_one("SELECT comment_num FROM blog")["comment_num"], int(winner == "approved"))
    case.assertFalse(service.review(comment.id, winner, 10, 0)[1])
    case.assertEqual(service.pending_summary().pending_count, 0)
    db.execute("UPDATE blog SET is_deleted=1, archived_at=UTC_TIMESTAMP() WHERE id=1")
    if winner == "approved":
        service.review(comment.id, "rejected", 9, 1)
    row = service.admin_list(status="rejected", page=1, page_size=10).items[0]
    case.assertTrue(row.archived)
    case.assertFalse(row.article_available)
    with case.assertRaises(HTTPException) as unavailable:
        service.review(comment.id, "approved", 10, row.review_version)
    case.assertEqual(unavailable.exception.status_code, 422)
    case.assertEqual(db.fetch_one("SELECT comment_num FROM blog")["comment_num"], 0)
    db.execute("UPDATE blog SET archived_at=NULL WHERE id=1")
    case.assertEqual(service.admin_list(status="rejected", page=1, page_size=10).total, 0)


def publication_window(case):
    db = case.pool
    bodies = Bodies()
    valid = "a" * 64
    bodies.versions[valid] = {"content": "visible"}
    for number in range(1, 26):
        db.execute("INSERT INTO blog(id,title,created_at,body_revision,is_deleted) "
                   "VALUES(%s,%s,'2026-12-10 16:00:00',%s,%s)",
                   (number, str(number), valid if 1 < number < 10 else None, int(number == 9)))
    with patch.object(bodies, "find_one", side_effect=AssertionError("unexpected full body read")):
        first = recent_publications(db, bodies)
        case.assertEqual([x.id for x in first.items], [8, 7, 6, 5, 4])
        db.execute("UPDATE blog SET is_deleted=1, archived_at=UTC_TIMESTAMP() WHERE id=3")
        db.execute("INSERT INTO blog(title,body_revision) VALUES('new',%s)", (valid,))
        second = recent_publications(db, bodies, first.next_cursor)
        case.assertEqual([x.id for x in second.items], [2, 1])
        case.assertIsNone(second.next_cursor)
