"""Moderated comments. UTC timestamps and all multi-step writes share a transaction."""
from fastapi import HTTPException

from src.core.auth import PUBLIC_READ, Principal, PublicReadPolicy, TargetContext
from src.modules.blog.public import has_public_body, visible_article_ids

from .schemas import AdminComment, AdminCommentPage, BlogComment, CommentPage, PendingCommentSummary


# Archive is reversible. Moderators can still remove a comment there, but
# a permanently deleted article and its comments must not be accessible.
_QUEUE = ("FROM blog_comments c JOIN blog b ON b.id = c.blog_id "
          "WHERE (COALESCE(b.is_deleted, 0) = 0 OR b.archived_at IS NOT NULL)")


class CommentRepository:
    def __init__(self, db, content_db):
        self.db = db
        self.content_db = content_db

    def _is_public(self, db, article):
        PublicReadPolicy().require(Principal(), PUBLIC_READ, TargetContext())
        return (article and article["archived_at"] is None and not article["is_deleted"]
                and has_public_body(db, self.content_db, article))

    def list(self, *, blog_id, page=1, page_size=20):
        source = ("FROM blog_comments c JOIN blog b ON b.id = c.blog_id WHERE "
                  "COALESCE(b.is_deleted, 0) = 0 AND c.blog_id = %s AND c.status = 'approved'")
        with self.db.unit_of_work(isolation_level="REPEATABLE READ") as tx:
            article = tx.fetch_one(
                "SELECT id, body_revision, is_deleted, archived_at FROM blog WHERE id = %s", (blog_id,),
            )
            if not self._is_public(tx, article):
                raise HTTPException(404, "文章不存在")
            count = tx.fetch_one(f"SELECT COUNT(*) AS total {source}", (blog_id,))
            rows = tx.fetch_all(
                f"SELECT c.id, c.blog_id, c.author_name, c.content, c.status, c.created_at {source} "
                "ORDER BY c.id DESC LIMIT %s OFFSET %s",
                (blog_id, page_size, (page - 1) * page_size),
            )
        return CommentPage(items=rows, total=count["total"], page=page, page_size=page_size)

    def pending_summary(self):
        row = self.db.fetch_one(
            "SELECT COUNT(*) AS pending_count, COUNT(b.archived_at) AS archived_count, "
            f"MIN(c.created_at) AS oldest_at {_QUEUE} AND c.status = 'pending'"
        )
        return PendingCommentSummary(**row)

    def admin_list(self, *, status, page, page_size):
        source = _QUEUE + " AND c.status = %s"
        with self.db.unit_of_work(isolation_level="REPEATABLE READ") as tx:
            count = tx.fetch_one("SELECT COUNT(*) AS total " + source, (status,))
            rows = tx.fetch_all(
                "SELECT c.id, c.blog_id, c.author_name, c.content, c.status, c.created_at, c.review_version, "
                "b.title AS article_title, b.archived_at IS NOT NULL AS archived, b.body_revision "
                f"{source} ORDER BY c.id DESC LIMIT %s OFFSET %s",
                (status, page_size, (page - 1) * page_size),
            )
        articles = {r["blog_id"]: {"id": r["blog_id"], "body_revision": r["body_revision"]}
                    for r in rows if not r["archived"]}
        visible = visible_article_ids(self.db, self.content_db, articles.values())
        return AdminCommentPage(
            items=[AdminComment(**r, article_available=r["blog_id"] in visible) for r in rows],
            total=count["total"], page=page, page_size=page_size,
        )

    def create(self, blog_id, user_id, author_name, content):
        with self.db.unit_of_work() as tx:
            # Serialize submissions by account across API workers before checking the cooldown.
            if not tx.fetch_one("SELECT id FROM users WHERE id = %s FOR UPDATE", (user_id,)):
                raise HTTPException(401, "请重新登录")
            article = tx.fetch_one(
                "SELECT id, body_revision, is_deleted, archived_at FROM blog WHERE id = %s FOR UPDATE",
                (blog_id,),
            )
            if not self._is_public(tx, article):
                raise HTTPException(404, "文章不存在")
            recent = tx.fetch_one(
                "SELECT id FROM blog_comments WHERE user_id = %s "
                "AND created_at > UTC_TIMESTAMP() - INTERVAL 30 SECOND LIMIT 1",
                (user_id,),
            )
            if recent:
                raise HTTPException(429, "评论过于频繁，请等待 30 秒后重试", headers={"Retry-After": "30"})
            comment_id = tx.execute(
                "INSERT INTO blog_comments (blog_id, user_id, author_name, content, status, created_at) "
                "VALUES (%s, %s, %s, %s, 'pending', UTC_TIMESTAMP())",
                (blog_id, user_id, author_name[:128], content),
            )
            row = tx.fetch_one("SELECT * FROM blog_comments WHERE id = %s", (comment_id,))
            tx.commit()
        return BlogComment(**row)

    def review(self, comment_id, status, reviewer_id, expected_version):
        candidate = self.db.fetch_one("SELECT blog_id FROM blog_comments WHERE id = %s", (comment_id,))
        if not candidate:
            raise HTTPException(404, "评论不存在")
        blog_id = candidate["blog_id"]
        with self.db.unit_of_work() as tx:
            # Lock order matches publication and deletion. Locking reads see
            # the winning moderation decision before checking the version.
            blog = tx.fetch_one(
                "SELECT id, body_revision, is_deleted, archived_at FROM blog WHERE id = %s FOR UPDATE", (blog_id,),
            )
            if not blog or (blog["is_deleted"] and blog["archived_at"] is None):
                raise HTTPException(404, "文章不存在")
            row = tx.fetch_one("SELECT * FROM blog_comments WHERE id = %s FOR UPDATE", (comment_id,))
            if not row or row["blog_id"] != blog_id:
                raise HTTPException(404, "评论不存在")
            if row["status"] == status:
                return BlogComment(**row), False
            # Older clients can decide a pending comment once. A reversal
            # always requires the current version, including pre-upgrade rows.
            if (expected_version is None and row["status"] != "pending") or (
                expected_version is not None and row["review_version"] != expected_version
            ):
                raise HTTPException(409, "评论已被其他管理员处理，请刷新后重新确认")
            if status == "approved" and not self._is_public(tx, blog):
                raise HTTPException(422 if expected_version is not None else 409, "文章正文不可用，可以驳回这条评论")
            tx.execute(
                "UPDATE blog_comments SET status = %s, reviewed_by = %s, reviewed_at = UTC_TIMESTAMP(), "
                "review_version = review_version + 1 WHERE id = %s", (status, reviewer_id, comment_id),
            )
            total = tx.fetch_one(
                "SELECT COUNT(*) AS total FROM blog_comments WHERE blog_id = %s AND status = 'approved'",
                (blog_id,),
            )["total"]
            tx.execute("UPDATE blog SET comment_num = %s WHERE id = %s", (total, blog_id))
            tx.commit()
        return BlogComment(**{**row, "status": status}), True
