"""Private authoring. A draft is also the durable receipt for its last publication."""
import json
from datetime import datetime, timezone

from src.controller.blog_manage import BlogConflict, BlogManager
from src.type.blog_type import BlogHistoryDetail, BlogHistoryItem
from src.type.blog_type import BlogCreate, DraftDetail, DraftDocument, DraftReceipt, DraftSave, DraftSchedule, DraftSummary, TagNew


class DraftUnavailable(Exception):
    pass


class DraftInvalid(Exception):
    pass


_STATE = """CASE
    WHEN d.blog_id IS NULL THEN 'unpublished'
    WHEN b.archived_at IS NOT NULL THEN 'archived'
    WHEN b.id IS NULL OR b.is_deleted = 1 THEN 'deleted'
    WHEN b.revision <> d.base_revision THEN 'changed'
    ELSE 'current' END AS publication_state
    FROM blog_drafts d LEFT JOIN blog b ON b.id = d.blog_id"""
_CLEAR_SCHEDULE = ("scheduled_at = NULL, scheduled_revision = NULL, next_attempt_at = NULL, "
                   "schedule_attempts = 0, schedule_error = NULL")


class BlogDrafts:
    def __init__(self, manager: BlogManager, owner_id: int):
        self.manager = manager
        self.db = manager.db
        self.owner_id = owner_id

    def list_pending(self, offset: int, limit: int) -> list[DraftSummary]:
        rows = self.db.fetch_all(
            "SELECT d.draft_id, d.revision, d.published_revision, d.blog_id, d.base_revision, d.title, d.updated_at, "
            f"d.scheduled_at, d.next_attempt_at, d.schedule_attempts, d.schedule_error, {_STATE} "
            "WHERE d.owner_id = %s AND d.revision > d.published_revision "
            "ORDER BY d.updated_at DESC, d.draft_id DESC LIMIT %s OFFSET %s",
            (self.owner_id, limit, offset),
        )
        return [DraftSummary(**row) for row in rows]

    def history(self, blog_id: int, before: int | None, limit: int) -> list[BlogHistoryItem]:
        rows = self.db.fetch_all(
            "SELECT h.revision, h.title, h.author, h.updated_at FROM blog_history h "
            "JOIN blog b ON b.id = h.blog_id WHERE h.blog_id = %s AND COALESCE(b.is_deleted, 0) = 0 "
            + ("AND h.revision < %s " if before is not None else "")
            + "ORDER BY h.revision DESC LIMIT %s",
            (blog_id, before, limit) if before is not None else (blog_id, limit),
        )
        return [BlogHistoryItem(**row) for row in rows]

    def read_revision(self, blog_id: int, revision: int) -> BlogHistoryDetail:
        row = self.db.fetch_one(
            "SELECT h.*, b.revision AS current_revision FROM blog_history h JOIN blog b ON b.id = h.blog_id "
            "WHERE h.blog_id = %s AND h.revision = %s AND COALESCE(b.is_deleted, 0) = 0",
            (blog_id, revision),
        )
        if not row:
            raise DraftUnavailable("未找到该历史版本")
        body = self.manager.contentDB.find_one("blog_body_versions", {"_id": row["body_revision"]})
        if not body or not isinstance(body.get("content"), str):
            raise DraftUnavailable("找不到该版本的正文")
        try:
            document = DraftDocument(
                title=row["title"], author=row["author"] or "", abstract=row["abstract"] or "",
                category=row["category"] if (row["category"] or 0) > 0 else None,
                tag=json.loads(row["tag_ids"]), content=body["content"],
            )
        except ValueError as error:
            raise DraftInvalid("此版本无法按现有草稿格式恢复") from error
        return BlogHistoryDetail(**row, document=document)

    def get(self, draft_id: str, *, tx=None) -> DraftDetail:
        row = (tx or self.db).fetch_one(
            f"SELECT d.*, {_STATE} WHERE d.owner_id = %s AND d.draft_id = %s" + (" FOR UPDATE" if tx else ""),
            (self.owner_id, draft_id),
        )
        if not row:
            raise DraftUnavailable("草稿不存在")
        row["document"] = DraftDocument.model_validate_json(row["document"])
        return DraftDetail(**row)

    def save(self, draft_id: str, request: DraftSave) -> DraftDetail:
        with self.db.unit_of_work() as tx:
            key = (self.owner_id, draft_id)
            if request.expected_revision == 0:
                # Serialize first saves even when two network retries arrive together.
                tx.execute(
                    "INSERT INTO blog_drafts (owner_id, draft_id, document) VALUES (%s, %s, %s) "
                    "ON DUPLICATE KEY UPDATE draft_id = draft_id",
                    (*key, request.document.model_dump_json()),
                )
            draft = self.get(draft_id, tx=tx)
            if draft.scheduled_at:
                raise BlogConflict("请先取消定时发布，再编辑草稿")
            if draft.revision:
                same = (draft.blog_id == request.blog_id and draft.base_revision == request.base_revision
                        and draft.document == request.document)
                if same and draft.revision in (request.expected_revision, request.expected_revision + 1):
                    return draft
                if (draft.revision != request.expected_revision or draft.blog_id != request.blog_id
                        or (draft.base_revision is not None and request.base_revision < draft.base_revision)):
                    raise BlogConflict("草稿已更新，请比较最新草稿")
            self.manager.images.save_draft(tx, self.owner_id, draft_id, request.blog_id,
                                           request.document.content)
            tx.execute(
                "UPDATE blog_drafts SET document = %s, title = %s, blog_id = %s, base_revision = %s, "
                f"{_CLEAR_SCHEDULE}, revision = revision + 1, updated_at = NOW() WHERE owner_id = %s AND draft_id = %s",
                (request.document.model_dump_json(), request.document.title, request.blog_id, request.base_revision, *key),
            )
            saved = self.get(draft_id, tx=tx)
            tx.commit()
            return saved

    @staticmethod
    def _receipt(draft: DraftDetail) -> DraftReceipt:
        return DraftReceipt(**draft.model_dump(exclude={"document"}),
                            category=draft.document.category, tag=draft.document.tag)

    def publish(self, draft_id: str, expected_revision: int) -> DraftReceipt:
        with self.db.unit_of_work() as tx:
            draft = self.get(draft_id, tx=tx)
            if expected_revision != draft.revision:
                raise BlogConflict("草稿已更新，请比较最新草稿")
            if draft.revision == draft.published_revision:
                return self._receipt(draft)
            receipt = self.publish_locked(tx, draft)
            tx.commit()
            return receipt

    @staticmethod
    def _validate(tx, draft: DraftDetail):
        if draft.publication_state in ("archived", "deleted"):
            raise DraftUnavailable("原文章已归档或删除，草稿已保留")
        if draft.publication_state == "changed":
            raise BlogConflict("原文章已更新，请比较最新版本")
        doc = draft.document
        if not doc.title.strip() or not doc.author.strip() or not doc.content.strip() or not (doc.category or doc.new_category):
            raise DraftInvalid("发布前请填写标题、署名、分类和正文")
        if doc.category and not tx.fetch_one("SELECT id FROM category WHERE id = %s", (doc.category,)):
            raise DraftInvalid("文章分类不存在，请重新选择")
        tags = sorted(set(doc.tag))
        if tags:
            placeholders = ",".join(["%s"] * len(tags))
            rows = tx.fetch_all(f"SELECT id FROM tag WHERE id IN ({placeholders})", tuple(tags))
            if len(rows) != len(tags):
                raise DraftInvalid("部分标签不存在，请重新选择")
        return tags

    def schedule(self, draft_id: str, request: DraftSchedule) -> DraftDetail:
        with self.db.unit_of_work() as tx:
            draft = self.get(draft_id, tx=tx)
            if draft.revision != request.expected_revision or draft.revision == draft.published_revision:
                raise BlogConflict("草稿已更新或已发布，请刷新后确认")
            target = request.scheduled_at
            if target is None:
                if not draft.scheduled_at:
                    raise BlogConflict("定时发布已取消或结束，请刷新后确认")
            else:
                self._validate(tx, draft)
                self.manager.images.check_publication(tx, self.owner_id, draft.blog_id, draft.document.content)
                if target <= datetime.now(timezone.utc):
                    raise DraftInvalid("请选择未来的发布时间")
                target = target.astimezone(timezone.utc).replace(tzinfo=None)
            revision = draft.revision + 1
            tx.execute(
                "UPDATE blog_drafts SET revision = %s, scheduled_revision = %s, scheduled_at = %s, "
                "next_attempt_at = %s, schedule_attempts = 0, schedule_error = NULL, updated_at = NOW() "
                "WHERE owner_id = %s AND draft_id = %s",
                (revision, revision if target else None, target, target, self.owner_id, draft_id),
            )
            result = self.get(draft_id, tx=tx)
            tx.commit()
            return result

    def publish_locked(self, tx, draft: DraftDetail) -> DraftReceipt:
        """The caller owns the draft row lock and commits the publication and receipt together."""
        tags = self._validate(tx, draft)
        doc = draft.document
        if doc.new_category:
            doc.category = int(tx.execute(
                "INSERT INTO category (name) VALUES (%s) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)",
                (doc.new_category.strip(),),
            ))
            doc.new_category = None
        article = BlogCreate(
            title=doc.title.strip(), author=doc.author.strip(), abstract=doc.abstract.strip() or doc.content[:100],
            content=doc.content, tag=[*tags, *(TagNew(name=name) for name in doc.new_tags)],
            category=doc.category, expected_revision=draft.base_revision,
        )
        if draft.blog_id is None:
            blog_id = self.manager.insert_article(tx, article, self.owner_id)
            revision = 0
        else:
            blog_id = draft.blog_id
            revision = self.manager.replace_article(tx, blog_id, article, self.owner_id)
            if revision is None:
                raise DraftUnavailable("原文章已删除，草稿已保留")
        if doc.new_tags:
            doc.tag = [row["tag_id"] for row in tx.fetch_all(
                "SELECT tag_id FROM blog_tag WHERE blog_id = %s ORDER BY tag_id", (blog_id,),
            )]
            doc.new_tags = []
        tx.execute(
            "UPDATE blog_drafts SET blog_id = %s, base_revision = %s, published_revision = revision, "
            f"document = %s, {_CLEAR_SCHEDULE}, updated_at = NOW() WHERE owner_id = %s AND draft_id = %s",
            (blog_id, revision, doc.model_dump_json(), self.owner_id, draft.draft_id),
        )
        return self._receipt(self.get(draft.draft_id, tx=tx))
