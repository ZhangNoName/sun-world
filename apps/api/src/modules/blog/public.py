"""The blog module's supported application interface."""

from .drafts import BlogDrafts, DraftInvalid, DraftUnavailable
from .media import ArticleImageError, ArticleImages, private_media_root
from .repository import BlogPublicRepository, list_archived, recent_publications, InvalidPublicationCursor
from .scheduling import BlogWritesPaused, blog_write_window, publication_scheduler
from .service import BlogPublicQueryService


def create_public_queries(metadata_db, content_db, *, policy=None) -> BlogPublicQueryService:
    return BlogPublicQueryService(BlogPublicRepository(metadata_db, content_db), policy)


__all__ = [
    "BlogPublicQueryService", "create_public_queries", "create_public_tools",
    "ArticleImageError", "ArticleImages", "private_media_root",
    "BlogWritesPaused", "blog_write_window", "publication_scheduler",
    "recent_publications", "InvalidPublicationCursor", "visible_article_ids",
    "list_archived", "BlogDrafts", "DraftInvalid", "DraftUnavailable", "visible_totals", "has_public_body",
]


def visible_totals(metadata_db, content_db):
    return BlogPublicRepository(metadata_db, content_db).visible_totals()


def visible_article_ids(metadata_db, content_db, articles):
    return {item["id"] for item in BlogPublicRepository(metadata_db, content_db).visible_rows(articles)}


def has_public_body(metadata_db, content_db, metadata):
    return bool(BlogPublicRepository(metadata_db, content_db).visible_rows([metadata]))



def create_public_tools(metadata_db, content_db, *, policy=None):
    """Public tool facade; metadata_db may be the caller's current UOW.

    This keeps final citation reads on the existing run connection instead of
    borrowing another pooled MySQL connection while the run row is locked.
    """
    from .tools import BlogPublicTools
    return BlogPublicTools(create_public_queries(metadata_db, content_db, policy=policy))
