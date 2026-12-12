from datetime import datetime, timezone
from typing import List, Literal, Optional, Union
import uuid
from pydantic import AwareDatetime, BaseModel, Field, field_validator, model_validator

class Category(BaseModel):
    id: int = Field(..., description="分类 ID")
    name: str = Field(..., description="分类名称")


class Blog(BaseModel):
    id: int = Field(default_factory=lambda: str(uuid.uuid4()), description="博客的唯一标识符")
    title: str = Field(..., description="博客标题")
    content: str = Field(..., description="博客内容")
    author: Optional[str] = Field(default="zxy", description="作者")
    created_at: datetime = Field(default_factory=datetime.now, description="创建时间")
    updated_at: datetime = Field(default_factory=datetime.now, description="更新时间")



class TagExisting(BaseModel):
    id: int = Field(..., description="已有标签的 ID")

class TagNew(BaseModel):
    name: str = Field(..., description="新增标签的名称")

class BlogCreate(Blog):
    id: Optional[int] = Field(None, description="博客的唯一标识符")
    abstract: str = Field(..., description="文章摘要")
    tag: List[Union[int, TagNew]] = Field(..., description="文章标签（可以是已有标签ID或新增标签）")
    category: int = Field(..., gt=0, description="分类")
    expected_revision: int | None = Field(None, ge=0, description="编辑起点的整篇文章版本")

    @field_validator("title", "content")
    @classmethod
    def require_nonblank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("标题和正文不能为空")
        return value


class BlogBase(BaseModel):
    id: int = Field(default_factory=lambda: str(uuid.uuid4()), description="博客的唯一标识符")
    title: str = Field(..., description="博客标题")
    author: Optional[str] = Field(default="zxy", description="作者")
    updated_at: datetime = Field(default_factory=datetime.now, description="更新时间")
    abstract: str = Field(..., description="文章摘要")
    view_num: int = Field(0, description="浏览次数")
    comment_num: int = Field(0, description="评论次数")
    byte_num: int = Field(0, description="Markdown 源码非空白字符数")
    tag: Optional[List[int]] = Field(default_factory=list, description="标签")
    category: Optional[int] = Field(None, description="分类")
    revision: int = Field(0, description="整篇文章版本")
    archived_at: datetime | None = Field(default=None, exclude_if=lambda value: value is None)

    @field_validator("archived_at")
    @classmethod
    def archive_utc(cls, value):
        return as_utc(value)


def as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


class BlogArchiveChange(BaseModel):
    expected_revision: int = Field(ge=0)
    archived: bool


class BlogDetail(BlogBase):
    content: str = Field(..., description="博客内容")
    created_at: datetime = Field(default_factory=datetime.now, description="创建时间")


class BlogPage(BaseModel):
    list: List[BlogBase] = Field(default_factory=list, description="当前页博客列表")
    page: int = Field(..., description="当前页码")
    page_size: int = Field(..., description="每页数量")
    total: int = Field(..., description="总条数")


class RecentPublication(BaseModel):
    id: int
    title: str
    author: str | None
    created_at: datetime = Field(description="First publication in the blog database's wall clock")


class RecentPublications(BaseModel):
    items: list[RecentPublication]
    next_cursor: str | None


class BlogCreateResult(BaseModel):
    id: int = Field(..., description="新建博客 ID")


class ArticleMedia(BaseModel):
    media_id: str
    filename: str
    media_type: str
    size: int
    created_at: datetime
    in_use: bool
    published: bool

    @field_validator("created_at")
    @classmethod
    def upload_utc(cls, value):
        return as_utc(value)


class DraftDocument(BaseModel):
    title: str = Field(max_length=255)
    author: str = Field(max_length=255)
    abstract: str = Field(max_length=1000)
    content: str = Field(max_length=1_000_000)
    category: int | None = Field(ge=1)
    tag: list[int] = Field(max_length=100)
    new_tags: list[str] = Field(default_factory=list, max_length=100)
    new_category: str | None = Field(None, min_length=1, max_length=255)

    @model_validator(mode="after")
    def validate_metadata(self):
        if self.new_category is not None and (not self.new_category.strip() or self.category is not None):
            raise ValueError("请选择已有分类或填写新分类")
        if len(self.tag) + len(self.new_tags) > 100 or any(
            not name.strip() or len(name) > 255 for name in self.new_tags
        ):
            raise ValueError("标签不能留空，最多 100 个，每个不超过 255 字符")
        return self


class DraftSave(BaseModel):
    expected_revision: int = Field(ge=0)
    blog_id: int | None = Field(gt=0)
    base_revision: int | None = Field(ge=0)
    document: DraftDocument

    @model_validator(mode="after")
    def require_edit_version(self):
        if (self.blog_id is None) != (self.base_revision is None):
            raise ValueError("编辑已发布文章时必须指定版本")
        return self


class DraftPublish(BaseModel):
    expected_revision: int = Field(gt=0)


class DraftSchedule(DraftPublish):
    scheduled_at: AwareDatetime | None = Field(description="带时区的发布时间，明确传 null 表示取消")


class DraftSummary(BaseModel):
    draft_id: str
    revision: int
    published_revision: int
    blog_id: int | None
    base_revision: int | None
    title: str
    updated_at: datetime
    scheduled_at: datetime | None = None
    next_attempt_at: datetime | None = None
    schedule_attempts: int = 0
    schedule_error: Literal["conflict", "unavailable", "invalid", "permission", "storage"] | None = None
    publication_state: Literal["unpublished", "current", "changed", "archived", "deleted"] = "unpublished"

    @field_validator("scheduled_at", "next_attempt_at")
    @classmethod
    def schedule_utc(cls, value):
        return as_utc(value)


class DraftDetail(DraftSummary):
    document: DraftDocument


class DraftReceipt(DraftSummary):
    category: int
    tag: list[int]


class BlogHistoryItem(BaseModel):
    revision: int
    title: str
    author: str | None
    updated_at: datetime


class BlogHistoryDetail(BlogHistoryItem):
    document: DraftDocument
    current_revision: int
