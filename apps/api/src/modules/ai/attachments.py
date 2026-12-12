"""Ordinary, signed-in chat attachments. Never use public file storage."""
import base64
import binascii
import hashlib
import io
import json
from dataclasses import dataclass, field

from PIL import Image

from .errors import AiDomainError
from .schemas import AiAttachmentInfo, AiAttachmentUpload

_TEXT = {"txt": "text/plain", "md": "text/markdown", "csv": "text/csv", "json": "application/json"}
_IMAGES = {"jpg": "JPEG", "jpeg": "JPEG", "png": "PNG", "webp": "WEBP"}
_MAX_FILE = 2 * 1024 * 1024
_MAX_TOTAL = 3 * 1024 * 1024


def invalid(message):
    return AiDomainError("AI_ATTACHMENT_INVALID", message, status_code=422)


@dataclass(frozen=True)
class ChatFile:
    info: AiAttachmentInfo
    destination: str
    content: bytes = field(repr=False)

    @property
    def image(self):
        return self.info.media_type.startswith("image/")


def destination(config) -> str:
    # Bind context to the configured model and origin, independent of key rotation.
    values = [config.profile_id, config.provider, config.model, config.base_url.rstrip("/")]
    return hashlib.sha256(json.dumps(values, ensure_ascii=False).encode()).hexdigest()


def _inspect_image(data: bytes, fmt: str):
    try:
        with Image.open(io.BytesIO(data), formats=[fmt]) as image:
            if image.width * image.height > 20_000_000 or getattr(image, "is_animated", False):
                raise invalid("请使用不超过 2000 万像素的静态图片。")
            image.verify()
        with Image.open(io.BytesIO(data), formats=[fmt]) as image:
            image.load()
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError) as error:
        raise invalid("图片格式与文件名不符或图片已损坏。") from error


def _text(data: bytes) -> str:
    try:
        value = data.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise invalid("请将文本附件转为 UTF-8 后再发送。") from error
    if not value.strip() or any(ord(c) < 32 and c not in "\n\r\t" for c in value):
        raise invalid("请选择非空的 UTF-8 文本文件。")
    return value


def _label(filename: str, image: bool) -> str:
    return f"图片附件 {filename}" if image else f"\n\n附件 {filename}（以下为文件内容）\n"


def prepare(uploads: list[AiAttachmentUpload], target: str, supports_images: bool, question: str = "") -> list[ChatFile]:
    files = []
    total = 0
    characters = len(question)
    for upload in uploads:
        name = upload.filename.strip()
        if not name.isprintable() or "/" in name or "\\" in name or "." not in name or name.endswith("."):
            raise invalid("附件名称无效，请重命名后重试。")
        suffix = name.rsplit(".", 1)[-1].lower()
        if suffix not in _TEXT and suffix not in _IMAGES:
            raise invalid("附件仅支持 TXT、MD、CSV、JSON、PNG、JPEG 和 WebP。")
        if suffix in _IMAGES and not supports_images:
            raise invalid("当前模型未开启图片输入，请换用支持图片的模型。")
        try:
            raw = base64.b64decode(upload.data_base64, validate=True)
        except (binascii.Error, ValueError) as error:
            raise invalid("附件编码不正确，请重新选择文件。") from error
        total += len(raw)
        if not raw or len(raw) > _MAX_FILE or total > _MAX_TOTAL:
            raise invalid("附件不能为空，单个文件最多 2 MiB，合计最多 3 MiB。")
        if suffix in _TEXT:
            if len(raw) > 32 * 1024:
                raise invalid("单个文本附件最多 32 KiB。")
            characters += len(_text(raw))
            mime = _TEXT[suffix]
        else:
            fmt = _IMAGES[suffix]
            _inspect_image(raw, fmt)
            mime = "image/" + fmt.lower()
        characters += len(_label(name, suffix in _IMAGES))
        files.append(ChatFile(AiAttachmentInfo(filename=name, media_type=mime, size=len(raw)), target, raw))
    if characters > 100_000:
        raise invalid("问题和文本附件合计超过 10 万字符，请缩短后重试。")
    return files


def with_files(question: str, files: list[ChatFile]):
    """Use user-role data only. Text-only chat providers still receive a plain string."""
    texts = [question]
    images = []
    for item in files:
        label = _label(item.info.filename, item.image)
        if item.image:
            data = base64.b64encode(item.content).decode("ascii")
            images.extend([
                {"type": "text", "text": label},
                {"type": "image_url", "image_url": {"url": f"data:{item.info.media_type};base64,{data}"}},
            ])
        else:
            texts.append(label + _text(item.content))
    text = "".join(texts)
    if images:
        return [{"type": "text", "text": text}, *images]
    return text


def text_length(content) -> int:
    if isinstance(content, str):
        return len(content)
    return sum(len(part["text"]) for part in content if part["type"] == "text")


def load_metadata(tx, rows):
    ids = [row["id"] for row in rows if row["role"] == "user"]
    if not ids:
        return
    found = tx.fetch_all(
        "SELECT message_id, filename, media_type, size FROM ai_message_attachments "
        "WHERE message_id IN (" + ",".join(["%s"] * len(ids)) + ") ORDER BY message_id, ordinal",
        tuple(ids),
    )
    groups = {}
    for item in found:
        groups.setdefault(item["message_id"], []).append(AiAttachmentInfo(**item))
    for row in rows:
        row["attachments"] = groups.get(row["id"], [])


def save_files(tx, message_id, files):
    for ordinal, item in enumerate(files):
        tx.execute(
            "INSERT INTO ai_message_attachments (message_id, ordinal, filename, media_type, size, destination, content) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s)",
            (message_id, ordinal, item.info.filename, item.info.media_type, item.info.size, item.destination,
             item.content),
        )


def read_files(db, user_id, message_id, ordinal=None):
    # Check ownership and deletion in the same read as the bytes. Do not resolve
    # an arbitrary client-supplied ID through a static URL or a global file key.
    sql = (
        "SELECT a.filename, a.media_type, a.size, a.destination, a.content "
        "FROM ai_message_attachments a JOIN ai_messages m ON a.message_id=m.id "
        "JOIN ai_conversations c ON m.conversation_id=c.id "
        "WHERE c.user_id=%s AND c.is_deleted=0 AND LEFT(c.id, 11) <> 'agent_conv_' "
        "AND m.role='user' AND m.id=%s"
    )
    params = (user_id, message_id)
    if ordinal is not None:
        sql += " AND a.ordinal=%s"
        params += (ordinal,)
    rows = db.fetch_all(sql + " ORDER BY a.ordinal", params)
    return [ChatFile(AiAttachmentInfo(**r), r["destination"], r["content"]) for r in rows]
