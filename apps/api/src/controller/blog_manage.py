import json
from datetime import datetime, timezone
from hashlib import sha256
from typing import Any, Dict, Optional, Union

from pymongo.write_concern import WriteConcern

from src.database.mongo.mongodb_manage import MongoDBManager
from src.database.mysql.mysql_manage import MySQLManager
from src.type.blog_type import BlogCreate, BlogDetail, TagNew


class ArchiveBodyUnavailable(Exception):
    pass


class BlogConflict(Exception):
    """The editor must compare its copy with the latest saved version."""


def article_length(content: str) -> int:
    return sum(not char.isspace() for char in content)


class BlogManager:
    def __init__(self, baseDB: MySQLManager, contentDB: MongoDBManager, *, media_root=None):
        from src.modules.blog.public import ArticleImages
        self.images = ArticleImages(baseDB, media_root)
        self.db = baseDB
        self.contentDB = contentDB

    def get_or_create_tag(self, tag: Union[int, TagNew], blog_id: int, *, transaction=None) -> int:
        """检查标签是否存在，不存在则创建"""
        db = transaction if transaction is not None else self.db
        if isinstance(tag, int) and not isinstance(tag, bool):
            tag_id = tag
        elif isinstance(tag, TagNew):
            tag_name = tag.name.strip()
            if not tag_name:
                raise ValueError("Tag name cannot be empty")
            sql = "SELECT id FROM tag WHERE name = %s"
            existing = db.fetch_one(sql, (tag_name,))
            if existing:
                tag_id = int(existing["id"])
            else:
                create_sql = "INSERT INTO tag (name) VALUES (%s) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)"
                tag_id = int(db.execute(create_sql, (tag_name,)))
        else:
            raise TypeError("Tag must be an integer ID or TagNew")

        blog_tag_sql = "INSERT IGNORE INTO blog_tag (blog_id, tag_id) VALUES (%s, %s)"
        db.execute(blog_tag_sql, (blog_id, tag_id))
        return tag_id

    def _stage_body(self, content: str) -> str:
        revision = sha256(content.encode("utf-8")).hexdigest()
        self.contentDB._maybe_reconnect()
        versions = self.contentDB.db["blog_body_versions"].with_options(
            write_concern=WriteConcern(w="majority", j=True, wtimeout=10000),
        )
        versions.update_one(
            {"_id": revision}, {"$setOnInsert": {"content": content}}, upsert=True,
        )
        return revision

    def insert_article(self, tx, blog: BlogCreate, owner_id: int | None = None) -> int:
        media_ids = self.images.check_publication(tx, owner_id, None, blog.content)
        revision = self._stage_body(blog.content)
        blog_id = tx.execute(
            "INSERT INTO blog (title, author, abstract, category, updated_at, is_deleted, body_revision, byte_num) "
            "VALUES (%s, %s, %s, %s, NOW(), 0, %s, %s)",
            (blog.title, blog.author, blog.abstract, blog.category, revision, article_length(blog.content)),
        )
        self.images.bind_body(tx, blog_id, revision, media_ids)
        for tag in blog.tag:
            self.get_or_create_tag(tag, blog_id, transaction=tx)
        return blog_id

    def add_blog(self, blog: BlogCreate, owner_id: int | None = None) -> int:
        with self.db.unit_of_work() as tx:
            blog_id = self.insert_article(tx, blog, owner_id)
            tx.commit()
            return blog_id

    def delete_blog(self, blog_id: int, expected_revision: int | None = None) -> bool:
        return self.change_visibility(blog_id, None, expected_revision)

    def change_visibility(self, blog_id: int, archived: bool | None, expected_revision: int | None) -> bool:
        """Archive, restore or permanently remove from the management list (None)."""
        with self.db.unit_of_work() as tx:
            row = tx.fetch_one(
                "SELECT id, revision, body_revision, is_deleted, archived_at FROM blog WHERE id = %s FOR UPDATE",
                (blog_id,),
            )
            if not row or (row["is_deleted"] and row["archived_at"] is None):
                return False
            if expected_revision is not None and row["revision"] != expected_revision:
                raise BlogConflict("文章已变化，请刷新列表后重新确认")
            if archived is not None and bool(row["archived_at"]) == archived:
                raise BlogConflict("文章状态已变化，请刷新列表")
            if archived is False:
                revision = row["body_revision"]
                body = (self.contentDB.find_one("blog_body_versions", {"_id": revision})
                        if revision else self.contentDB.find_one("blogs", {"blogId": row["id"]}))
                content = body.get("content") if body else None
                if (not isinstance(content, str) or not content.strip()
                        or (revision and sha256(content.encode("utf-8")).hexdigest() != revision)):
                    raise ArchiveBodyUnavailable("归档正文不可用，无法恢复公开")
                ids = self.images.check_publication(tx, None, blog_id, content)
                if ids:
                    if not revision:
                        raise ArchiveBodyUnavailable("历史文章缺少插图版本，无法恢复公开")
                    self.images.bind_body(tx, blog_id, revision, ids)
            # Old readers already exclude is_deleted=1. The timestamp alone
            # distinguishes an archive from a historical, non-restorable deletion.
            stamp = datetime.now(timezone.utc).replace(tzinfo=None) if archived else None
            tx.execute(
                "UPDATE blog SET is_deleted = %s, archived_at = %s, revision = revision + 1 WHERE id = %s",
                (int(archived is not False), stamp, row["id"]),
            )
            tx.commit()
            return True

    def _archive_revision(self, tx, blog_id: int, row: dict) -> None:
        revision = row["body_revision"]
        if not revision:
            body = self.contentDB.find_one("blogs", {"blogId": blog_id})
            if not body or not isinstance(body.get("content"), str):
                # Allow a missing legacy body to be repaired without inventing a snapshot.
                return
            revision = self._stage_body(body["content"])
        # A current read is required even if the caller read another table before taking the blog lock.
        tags = tx.fetch_all("SELECT tag_id FROM blog_tag WHERE blog_id = %s ORDER BY tag_id FOR UPDATE", (blog_id,))
        tx.execute(
            "INSERT INTO blog_history (blog_id, revision, title, author, abstract, category, tag_ids, "
            "body_revision, updated_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (blog_id, row["revision"], row["title"], row["author"], row["abstract"], row["category"],
             json.dumps([tag["tag_id"] for tag in tags]), revision, row["updated_at"]),
        )

    def replace_article(self, tx, blog_id: int, blog: BlogCreate, owner_id: int | None = None) -> int | None:
        existing = tx.fetch_one(
            "SELECT revision, title, author, abstract, category, body_revision, updated_at FROM blog "
            "WHERE id = %s AND COALESCE(is_deleted, 0) = 0 FOR UPDATE",
            (blog_id,),
        )
        if not existing:
            return None
        if blog.expected_revision is not None and existing["revision"] != blog.expected_revision:
            raise BlogConflict("文章已被更新，请比较最新版本后再发布")
        media_ids = self.images.check_publication(tx, owner_id, blog_id, blog.content)
        self._archive_revision(tx, blog_id, existing)
        tx.execute("DELETE FROM blog_tag WHERE blog_id = %s", (blog_id,))
        for tag in blog.tag:
            self.get_or_create_tag(tag, blog_id, transaction=tx)
        body_revision = self._stage_body(blog.content)
        self.images.bind_body(tx, blog_id, body_revision, media_ids)
        tx.execute(
            "UPDATE blog SET title = %s, author = %s, abstract = %s, category = %s, "
            "updated_at = NOW(), body_revision = %s, byte_num = %s, revision = revision + 1 WHERE id = %s",
            (blog.title, blog.author, blog.abstract, blog.category, body_revision, article_length(blog.content), blog_id),
        )
        return existing["revision"] + 1

    def update_blog(self, blog_id: int, blog: BlogCreate, owner_id: int | None = None) -> bool:
        with self.db.unit_of_work() as tx:
            if self.replace_article(tx, blog_id, blog, owner_id) is None:
                return False
            tx.commit()
            return True

    def record_view(self, blog_id: int) -> bool:
        from src.modules.blog.public import has_public_body
        row = self.db.fetch_one(
            "SELECT id, body_revision, revision FROM blog WHERE id = %s AND COALESCE(is_deleted, 0) = 0",
            (blog_id,),
        )
        if not row or not has_public_body(self.db, self.contentDB, row):
            return False
        return self.db.execute(
            "UPDATE blog SET view_num = COALESCE(view_num, 0) + 1 "
            "WHERE id = %s AND revision = %s AND COALESCE(is_deleted, 0) = 0", (blog_id, row["revision"]),
        ) > 0

    def _public_queries(self):
        from src.modules.blog.public import create_public_queries
        return create_public_queries(self.db, self.contentDB)

    def get_blog(self, blog_id: int) -> BlogDetail | None:
        from src.core.auth import Principal
        return self._public_queries().read(Principal(), blog_id)

    def get_blog_by_page(
        self, page: int, page_size: int, keyword: Optional[str] = None,
        sort_by: Optional[str] = None, sort_order: Optional[str] = None,
        category_id: int | None = None, tag_id: int | None = None,
    ) -> Dict[str, Any]:
        from src.core.auth import Principal
        return self._public_queries().list_page(
            Principal(), page, page_size, keyword, sort_by, sort_order, category_id=category_id, tag_id=tag_id,
        )
