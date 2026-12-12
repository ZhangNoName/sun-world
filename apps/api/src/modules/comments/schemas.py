from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field, field_validator

CommentStatus = Literal["pending", "approved", "rejected"]


class CommentInput(BaseModel):
    content: str = Field(min_length=1, max_length=2000)

    @field_validator("content")
    @classmethod
    def strip_content(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Comment cannot be blank")
        return value


class CommentReview(BaseModel):
    status: Literal["approved", "rejected"]
    expected_review_version: int | None = Field(default=None, ge=0, strict=True)


class BlogComment(BaseModel):
    id: int
    blog_id: int
    author_name: str
    content: str
    status: CommentStatus
    created_at: datetime

    @field_validator("created_at")
    @classmethod
    def utc_date(cls, value: datetime) -> datetime:
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


class CommentPage(BaseModel):
    items: list[BlogComment]
    total: int
    page: int
    page_size: int


class AdminComment(BlogComment):
    article_title: str
    archived: bool
    article_available: bool
    review_version: int


class AdminCommentPage(CommentPage):
    items: list[AdminComment]


class PendingCommentSummary(BaseModel):
    pending_count: int
    archived_count: int
    oldest_at: datetime | None

    @field_validator("oldest_at")
    @classmethod
    def oldest_utc(cls, value):
        return value.replace(tzinfo=timezone.utc) if value and value.tzinfo is None else value
