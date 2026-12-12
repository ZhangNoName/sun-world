"""Private author uploads, with public access derived from the live article body."""
import hashlib
import os
import re
from datetime import datetime, timezone
from pathlib import Path

from loguru import logger
from markdown_it import MarkdownIt
from PIL import Image

from src.modules.files.public import StoredUpload, UploadValidationError, store_image
from src.type.blog_type import ArticleMedia
from .repository import BlogPublicRepository

_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif"}
_MARKDOWN = MarkdownIt("commonmark").enable(["table", "strikethrough"])
_REFERENCE = re.compile(r"/blog-media/([0-9a-f]{32})")
_USAGE = """SELECT m.*,
    (EXISTS (SELECT 1 FROM blog_draft_media d WHERE d.media_id=m.media_id)
     OR EXISTS (SELECT 1 FROM blog_body_media r WHERE r.media_id=m.media_id)) AS in_use,
    EXISTS (SELECT 1 FROM blog_body_media r JOIN blog b
        ON b.id=r.blog_id AND b.body_revision=r.body_revision
        WHERE r.media_id=m.media_id AND COALESCE(b.is_deleted,0)=0) AS published
    FROM blog_media m"""


class ArticleImageError(ValueError):
    """Stable explanation for an image the author needs to replace or re-upload."""


def private_media_root(file_config: dict) -> Path:
    root = Path(os.getenv("BLOG_MEDIA_DIR") or Path.home() / ".local/share/sun-world/blog-media").resolve()
    for key in ("images_dir", "videos_dir"):
        static = Path(file_config[key]).resolve()
        if root.is_relative_to(static) or static.is_relative_to(root):
            raise RuntimeError("Private article media and public static directories must be separate")
    return root


def referenced_images(content: str) -> list[str]:
    """Only actual Markdown images count. Code samples, links and unused definitions stay private."""
    if "![" not in content:
        return []
    ids = set()
    for block in _MARKDOWN.parse(content):
        for token in block.children or ():
            if token.type != "image":
                continue
            src = token.attrGet("src") or ""
            if src.startswith("/blog-media/"):
                match = _REFERENCE.fullmatch(src)
                if not match:
                    raise ArticleImageError("图片地址无效，请从我的图片重新插入")
                ids.add(match[1])
    if len(ids) > 64:
        raise ArticleImageError("单篇文章最多使用 64 张上传图片")
    return sorted(ids)


def _checksum(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _verify(upload: StoredUpload) -> str:
    if upload.media_type not in _TYPES:
        raise ArticleImageError("请选择 PNG、JPEG、WebP 或 GIF 图片")
    try:
        with Image.open(upload.path) as image:
            if image.width * image.height > 20_000_000:
                raise ArticleImageError("图片超过 2000 万像素，请缩小尺寸后重试")
            image.verify()
        with Image.open(upload.path) as image:
            image.load()
    except ArticleImageError:
        raise
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError) as error:
        raise ArticleImageError("无法读取图片，请检查文件是否完整") from error
    return _checksum(upload.path)


class ArticleImages:
    def __init__(self, db, root: Path | None):
        self.db = db
        self.root = root

    def _path(self, row: dict) -> Path:
        if self.root is None:
            raise ArticleImageError("未配置文章图片目录")
        return self.root / (row["media_id"] + "." + _TYPES[row["media_type"]])

    def library(self, owner: int, offset: int, limit: int) -> list[ArticleMedia]:
        rows = self.db.fetch_all(
            _USAGE + " WHERE m.owner_id=%s ORDER BY m.created_at DESC, m.media_id DESC LIMIT %s OFFSET %s",
            (owner, limit, offset),
        )
        return [ArticleMedia(**row) for row in rows]

    async def upload(self, owner: int, file) -> ArticleMedia:
        from starlette.concurrency import run_in_threadpool
        if self.root is None:
            raise ArticleImageError("未配置文章图片目录")
        name = (file.filename or "").replace(chr(92), "/").split("/")[-1]
        name = "".join(c for c in name if c.isprintable()).strip()[:255] or "图片"
        try:
            stored = await store_image(file, self.root)
        except UploadValidationError as error:
            if error.code == "file_too_large":
                raise
            raise ArticleImageError("请选择完整的 PNG、JPEG、WebP 或 GIF 图片") from error
        return await run_in_threadpool(self._register, owner, name, stored)

    def _register(self, owner: int, name: str, stored: StoredUpload) -> ArticleMedia:
        keep = False
        try:
            checksum = _verify(stored)
            with self.db.unit_of_work() as tx:
                # One unique key per owner and content. Lost responses and concurrent
                # retries must not create multiple entries or mix different libraries.
                tx.execute(
                    "INSERT INTO blog_media (media_id,owner_id,filename,media_type,size,checksum,created_at) "
                    "VALUES (%s,%s,%s,%s,%s,%s,%s) ON DUPLICATE KEY UPDATE media_id=media_id",
                    (stored.id, owner, name, stored.media_type, stored.size, checksum,
                     datetime.now(timezone.utc).replace(tzinfo=None)),
                )
                row = tx.fetch_one(_USAGE + " WHERE m.owner_id=%s AND m.checksum=%s FOR UPDATE", (owner, checksum))
                entry = ArticleMedia(**row)
                if entry.media_id != stored.id:
                    # Re-uploading identical bytes can also recover a missing file.
                    os.replace(stored.path, self._path(row))
                # A lost commit acknowledgment may still mean the insert succeeded.
                keep = True
                tx.commit()
                return entry
        finally:
            if not keep:
                stored.path.unlink(missing_ok=True)

    def delete_unused(self, owner: int, media_id: str) -> bool:
        with self.db.unit_of_work(isolation_level="READ COMMITTED") as tx:
            row = tx.fetch_one("SELECT * FROM blog_media WHERE owner_id=%s AND media_id=%s FOR UPDATE",
                               (owner, media_id))
            if not row:
                return False
            if tx.fetch_one(_USAGE + " WHERE m.media_id=%s", (media_id,))["in_use"]:
                raise ArticleImageError("该图片仍用于草稿、文章或历史版本，无法删除")
            tx.execute("DELETE FROM blog_media WHERE owner_id=%s AND media_id=%s", (owner, media_id))
            tx.commit()
        try:
            self._path(row).unlink(missing_ok=True)
        except OSError:
            logger.warning("Removed media entry has an unreferenced file pending cleanup")
        return True

    def _read(self, row: dict | None):
        if not row:
            return None
        path = self._path(row)
        if not path.is_file() or path.stat().st_size != row["size"]:
            return None
        return path, row["media_type"]

    def preview(self, owner: int, media_id: str):
        # Admins can edit public articles and restore their historical versions.
        # An upload without such a publication is restricted to its owner.
        return self._read(self.db.fetch_one(
            "SELECT m.* FROM blog_media m WHERE m.media_id=%s AND (m.owner_id=%s OR EXISTS "
            "(SELECT 1 FROM blog_body_media r JOIN blog b ON b.id=r.blog_id "
            "WHERE r.media_id=m.media_id AND COALESCE(b.is_deleted,0)=0))",
            (media_id, owner),
        ))

    def public_image(self, blog_id: int, media_id: str, content_db):
        row = self.db.fetch_one(
            "SELECT m.*, b.id, b.body_revision FROM blog b JOIN blog_body_media r "
            "ON r.blog_id=b.id AND r.body_revision=b.body_revision JOIN blog_media m ON m.media_id=r.media_id "
            "WHERE b.id=%s AND COALESCE(b.is_deleted,0)=0 AND r.media_id=%s", (blog_id, media_id),
        )
        if not row or not BlogPublicRepository(self.db, content_db).visible_rows([row]):
            return None
        return self._read(row)

    def _validate(self, tx, ids, owner, blog_id, *, verify):
        if not ids:
            return
        # Lock in a fixed order before checking or creating references. Deletion
        # shares these locks and rechecks every reference after acquiring them.
        placeholders = ",".join(["%s"] * len(ids))
        rows = tx.fetch_all(
            "SELECT m.*, EXISTS (SELECT 1 FROM blog_body_media r WHERE r.blog_id=%s "
            "AND r.media_id=m.media_id) AS prior FROM blog_media m "
            f"WHERE m.media_id IN ({placeholders}) ORDER BY m.media_id FOR UPDATE", (blog_id, *ids),
        )
        if len(rows) != len(ids) or any(row["owner_id"] != owner and not row["prior"] for row in rows):
            raise ArticleImageError("图片不可用，请从我的图片重新插入")
        if verify:
            for row in rows:
                asset = self._read(row)
                if not asset or _checksum(asset[0]) != row["checksum"]:
                    raise ArticleImageError("图片缺失或损坏，请重新上传原图或替换图片")

    def save_draft(self, tx, owner, draft_id, blog_id, content):
        ids = referenced_images(content)
        self._validate(tx, ids, owner, blog_id, verify=False)
        tx.execute("DELETE FROM blog_draft_media WHERE owner_id=%s AND draft_id=%s", (owner, draft_id))
        for media_id in ids:
            tx.execute("INSERT INTO blog_draft_media (owner_id,draft_id,media_id) VALUES (%s,%s,%s)",
                       (owner, draft_id, media_id))

    def check_publication(self, tx, owner, blog_id, content):
        ids = referenced_images(content)
        self._validate(tx, ids, owner, blog_id, verify=True)
        return ids

    @staticmethod
    def bind_body(tx, blog_id, body_revision, media_ids):
        for media_id in media_ids:
            tx.execute("INSERT IGNORE INTO blog_body_media (blog_id,body_revision,media_id) VALUES (%s,%s,%s)",
                       (blog_id, body_revision, media_id))
