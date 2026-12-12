import json
from html import escape
from typing import Annotated, Literal
from uuid import UUID
from xml.etree import ElementTree as ET
from fastapi import File, Path, UploadFile, APIRouter, Depends, HTTPException, Query, Response, status
from fastapi.responses import FileResponse, HTMLResponse
from loguru import logger
from src.controller.blog_manage import ArchiveBodyUnavailable, BlogConflict, BlogManager
from src.modules.files.public import UploadValidationError
from src.type.blog_type import ArticleMedia
from src.modules.blog.public import ArticleImageError, BlogWritesPaused, blog_write_window
from src.modules.blog.public import BlogDrafts, DraftInvalid, DraftUnavailable, list_archived
from src.type.blog_type import BlogArchiveChange, DraftDetail, DraftPublish, DraftReceipt, DraftSave, DraftSchedule, DraftSummary
from src.type.blog_type import BlogHistoryDetail, BlogHistoryItem
from app_instance import app
from src.type.blog_type import BlogCreate, BlogCreateResult, BlogDetail, BlogPage
from src.core.response import ok, fail
from src.core.response import ApiResponse
from src.core.error_codes import BLOG_CREATE_FAILED, BLOG_IMAGE_UNAVAILABLE, BLOG_NOT_FOUND
from src.routers.auth.auth import require_admin


# 创建博客 API 路由
router = APIRouter(prefix="/blogs",tags=["blog"])

# 注入 BlogManager 依赖
def get_blog_manager() -> BlogManager:
    if not hasattr(app, 'blog'):
        raise HTTPException(status_code=500, detail="Blog manager not initialized")
    return app.blog

def require_blog_writes_open():
    try:
        with blog_write_window():
            yield
    except BlogWritesPaused as error:
        raise HTTPException(503, "博客发布切换中，请稍后重试", headers={"Retry-After": "5"}) from error


def author_id(user):
    return int(user["id"] if isinstance(user, dict) else user.id)


def author_drafts(
    response: Response,
    user=Depends(require_admin),
    manager: BlogManager = Depends(get_blog_manager),
):
    response.headers["Cache-Control"] = "private, no-store"
    return BlogDrafts(manager, author_id(user))


def authoring_result(action, *args):
    try:
        return action(*args)
    except BlogConflict as error:
        raise HTTPException(409, str(error)) from error
    except DraftUnavailable as error:
        raise HTTPException(404, str(error)) from error
    except ArticleImageError as error:
        raise HTTPException(422, {"code": BLOG_IMAGE_UNAVAILABLE, "message": str(error)}) from error
    except (ArchiveBodyUnavailable, DraftInvalid) as error:
        raise HTTPException(422, str(error)) from error


MediaId = Annotated[str, Path(pattern=r"^[0-9a-f]{32}$")]


@router.get("/media", response_model=ApiResponse[list[ArticleMedia]])
def own_images(
    offset: int = Query(0, ge=0), limit: int = Query(12, ge=1, le=48),
    drafts: BlogDrafts = Depends(author_drafts),
):
    return ok(data=drafts.manager.images.library(drafts.owner_id, offset, limit))


@router.post("/media", response_model=ApiResponse[ArticleMedia], status_code=201)
async def upload_image(
    file: UploadFile = File(...), drafts: BlogDrafts = Depends(author_drafts),
    _write_guard=Depends(require_blog_writes_open),
):
    try:
        return ok(data=await drafts.manager.images.upload(drafts.owner_id, file))
    except UploadValidationError as error:
        raise HTTPException(413, "图片不能超过 10 MiB") from error
    except ArticleImageError as error:
        raise HTTPException(422, str(error)) from error


@router.delete("/media/{media_id}", response_model=ApiResponse[None])
def delete_image(
    media_id: MediaId, drafts: BlogDrafts = Depends(author_drafts),
    _write_guard=Depends(require_blog_writes_open),
):
    try:
        if not drafts.manager.images.delete_unused(drafts.owner_id, media_id):
            raise HTTPException(404, "图片不存在")
    except ArticleImageError as error:
        raise HTTPException(409, str(error)) from error
    return ok(data=None, msg="图片已删除")


def _image_response(asset):
    headers = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
    if not asset:
        raise HTTPException(404, "图片不存在", headers=headers)
    path, media_type = asset
    return FileResponse(path, media_type=media_type, headers=headers)


@router.get("/media/{media_id}/preview", response_class=FileResponse)
def preview_image(media_id: MediaId, drafts: BlogDrafts = Depends(author_drafts)):
    return _image_response(drafts.manager.images.preview(drafts.owner_id, media_id))


@router.get("/archived", response_model=ApiResponse[BlogPage])
def archived_articles(
    response: Response,
    page: int = Query(1, ge=1), pageSize: int = Query(10, ge=1, le=100),
    keyword: str | None = Query(None, max_length=200),
    categoryId: int | None = Query(None, ge=1), tagId: int | None = Query(None, ge=1),
    sortBy: Literal["created_at", "updated_at", "view_num", "archived_at"] = "archived_at",
    sortOrder: Literal["asc", "desc"] = "desc",
    _current_user=Depends(require_admin), manager: BlogManager = Depends(get_blog_manager),
):
    response.headers["Cache-Control"] = "private, no-store"
    return ok(data=list_archived(manager.db, page, pageSize, keyword, sortBy, sortOrder, categoryId, tagId))


@router.put("/{blog_id}/archive", response_model=ApiResponse[None])
def archive_article(
    blog_id: int, request: BlogArchiveChange,
    _current_user=Depends(require_admin), _write_guard=Depends(require_blog_writes_open),
    manager: BlogManager = Depends(get_blog_manager),
):
    if not authoring_result(manager.change_visibility, blog_id, request.archived, request.expected_revision):
        raise HTTPException(404, "文章不存在或已删除")
    return ok(data=None, msg="文章已归档" if request.archived else "文章已恢复公开")


def scheduler_enabled():
    return bool(getattr(app.state, "blog_scheduler_enabled", False))


@router.get("/scheduling", response_model=ApiResponse[bool])
def scheduling_available(response: Response, _current_user=Depends(require_admin)):
    response.headers["Cache-Control"] = "private, no-store"
    return ok(data=scheduler_enabled())


@router.put("/drafts/{draft_id}/schedule", response_model=ApiResponse[DraftDetail])
def schedule_draft(
    draft_id: UUID, request: DraftSchedule, drafts: BlogDrafts = Depends(author_drafts),
    _write_guard=Depends(require_blog_writes_open),
):
    if request.scheduled_at is not None and not scheduler_enabled():
        raise HTTPException(503, "当前服务未启用定时发布")
    return ok(data=authoring_result(drafts.schedule, str(draft_id), request))


@router.get("/{blog_id}/history", response_model=ApiResponse[list[BlogHistoryItem]])
def blog_history(
    blog_id: int, before: int | None = Query(None, ge=0), limit: int = Query(20, ge=1, le=100),
    drafts: BlogDrafts = Depends(author_drafts),
):
    return ok(data=drafts.history(blog_id, before, limit))


@router.get("/{blog_id}/history/{revision}", response_model=ApiResponse[BlogHistoryDetail])
def read_blog_revision(blog_id: int, revision: int, drafts: BlogDrafts = Depends(author_drafts)):
    return ok(data=authoring_result(drafts.read_revision, blog_id, revision))


@router.get("/drafts", response_model=ApiResponse[list[DraftSummary]])
def list_drafts(
    offset: int = Query(0, ge=0), limit: int = Query(30, ge=1, le=100),
    drafts: BlogDrafts = Depends(author_drafts),
):
    return ok(data=drafts.list_pending(offset, limit))


@router.get("/drafts/{draft_id}", response_model=ApiResponse[DraftDetail])
def read_draft(draft_id: UUID, drafts: BlogDrafts = Depends(author_drafts)):
    return ok(data=authoring_result(drafts.get, str(draft_id)))


@router.put("/drafts/{draft_id}", response_model=ApiResponse[DraftDetail])
def save_draft(
    draft_id: UUID, request: DraftSave, drafts: BlogDrafts = Depends(author_drafts),
    _write_guard=Depends(require_blog_writes_open),
):
    return ok(data=authoring_result(drafts.save, str(draft_id), request), msg="草稿已保存")


@router.post("/drafts/{draft_id}/publish", response_model=ApiResponse[DraftReceipt])
def publish_draft(
    draft_id: UUID, request: DraftPublish, drafts: BlogDrafts = Depends(author_drafts),
    _write_guard=Depends(require_blog_writes_open),
):
    result = authoring_result(drafts.publish, str(draft_id), request.expected_revision)
    return ok(data=result, msg="已公开发布" if result.publication_state == "current" else "已读取历史发布记录")


# 创建新博客
@router.post("/", status_code=status.HTTP_201_CREATED, response_model=ApiResponse[BlogCreateResult])
def create_blog(
    blog: BlogCreate,
    _current_user=Depends(require_admin),
    _write_guard=Depends(require_blog_writes_open),
    blog_manager: BlogManager = Depends(get_blog_manager),
):
    """
    创建新的博客

    Args:
        blog (Blog): 新博客的数据模型

    Returns:
        dict: 包含新博客 ID 的字典
    """
    logger.info(
        "Creating blog title_length={} tag_count={} category={}",
        len(blog.title),
        len(blog.tag),
        blog.category,
    )

    res = authoring_result(blog_manager.add_blog, blog, author_id(_current_user))

    if res:
        return ok(data={"id": res}, msg="创建成功")
    else:
        return fail(msg="创建失败", code=BLOG_CREATE_FAILED)

@router.get("/{blog_id}/media/{media_id}", response_class=FileResponse)
def public_image(blog_id: int, media_id: MediaId, manager: BlogManager = Depends(get_blog_manager)):
    return _image_response(manager.images.public_image(blog_id, media_id, manager.contentDB))


# 获取指定博客
@router.get("/{blog_id}", response_model=ApiResponse[BlogDetail])
def get_blog(blog_id:int, blog_manager: BlogManager = Depends(get_blog_manager)):
    """
    获取指定 ID 的博客

    Args:
        blog_id (str): 博客的 ID

    Returns:
        Blog: 博客对象，如果不存在则抛出 404 错误
    """
    blog = blog_manager.get_blog(blog_id)
    logger.debug("Blog lookup completed blog_id={} found={}", blog_id, bool(blog))

    if not blog:
        return fail(msg="博客不存在", code=BLOG_NOT_FOUND)

    blog_dict = blog.model_dump()

    return ok(data=blog_dict, msg="获取成功")

@router.post("/{blog_id}/views", response_model=ApiResponse[None])
def record_blog_view(blog_id: int, blog_manager: BlogManager = Depends(get_blog_manager)):
    if not blog_manager.record_view(blog_id):
        return fail(msg="博客不存在", code=BLOG_NOT_FOUND)
    return ok(data=None)


@router.get("/{blog_id}/visibility", include_in_schema=False)
def public_visibility(blog_id: int, blog_manager: BlogManager = Depends(get_blog_manager)):
    visible = blog_manager.get_blog(blog_id) is not None
    return Response(status_code=204 if visible else 403, headers={"Cache-Control": "no-store"})


@router.get("/{blog_id}/document", include_in_schema=False)
def public_article_document(blog_id: int, blog_manager: BlogManager = Depends(get_blog_manager)):
    headers = {"Cache-Control": "no-store", "X-Blog-Document-Version": "1"}
    article = blog_manager.get_blog(blog_id)
    if article is None:
        return HTMLResponse("文章不存在", status_code=404, headers=headers)

    origin = "https://blog.sunworld.site"
    canonical = f"{origin}/blog/{article.id}"
    title = escape(article.title)
    description = article.abstract or article.content[:160]
    metadata = {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        "headline": article.title,
        "description": description,
        "datePublished": article.created_at.isoformat(),
        "dateModified": article.updated_at.isoformat(),
        "mainEntityOfPage": {"@type": "WebPage", "@id": canonical},
        "publisher": {"@type": "Organization", "name": "Sun World", "url": origin},
    }
    if article.author:
        metadata["author"] = {"@type": "Person", "name": article.author}
    # Keep text inert both in the JSON script and through the Nginx SSI filter.
    structured = json.dumps(metadata, ensure_ascii=False).replace("<", r"\u003c")
    summary = escape(description)
    document = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{title} - Sun World</title><meta name="description" content="{summary}">
<link rel="canonical" href="{canonical}">
<meta property="og:type" content="article"><meta property="og:url" content="{canonical}">
<meta property="og:title" content="{title} - Sun World"><meta property="og:description" content="{summary}">
<meta property="og:site_name" content="Sun World"><meta property="og:locale" content="zh_CN">
<meta name="twitter:card" content="summary"><meta name="twitter:title" content="{title} - Sun World">
<meta name="twitter:description" content="{summary}">
<script type="application/ld+json" data-ssg="true">{structured}</script>
<!--# include virtual="/_article-app-head.html" -->
</head><body><div id="app"><article class="ssg-article" data-ssg-route="{canonical}">
<header><h1>{title}</h1><p>{escape(article.abstract)}</p>
<time datetime="{article.created_at.isoformat()}">{article.created_at.date()}</time></header>
<pre>{escape(article.content)}</pre></article></div></body></html>"""
    return HTMLResponse(document, headers=headers)


@router.get("/public/sitemap.xml", include_in_schema=False)
def public_article_sitemap(blog_manager: BlogManager = Depends(get_blog_manager)):
    urls = ET.Element("urlset", xmlns="http://www.sitemaps.org/schemas/sitemap/0.9")
    seen = set()
    page, size = 1, 100
    while True:
        batch = blog_manager.get_blog_by_page(page, size, sort_by="created_at", sort_order="asc")
        for article in batch["list"]:
            if article.id in seen:
                continue
            seen.add(article.id)
            entry = ET.SubElement(urls, "url")
            ET.SubElement(entry, "loc").text = f"https://blog.sunworld.site/blog/{article.id}"
            ET.SubElement(entry, "lastmod").text = article.updated_at.date().isoformat()
        if page * size >= batch["total"]:
            break
        page += 1
    return Response(
        ET.tostring(urls, encoding="utf-8", xml_declaration=True),
        media_type="application/xml",
        headers={"Cache-Control": "no-store"},
    )


# 分页获取博客
@router.get("/", response_model=ApiResponse[BlogPage])
def get_blogs_paginated(
    page: int = Query(default=1, ge=1),
    pageSize: int = Query(default=10, ge=1, le=100),
    keyword: str | None = Query(default=None, max_length=200),
    categoryId: int | None = Query(default=None, ge=1),
    tagId: int | None = Query(default=None, ge=1),
    sortBy: Literal["created_at", "updated_at", "view_num"] = "updated_at",
    sortOrder: Literal["asc", "desc"] = "desc",
    blog_manager: BlogManager = Depends(get_blog_manager)
):
    """
    分页获取博客列表

    Args:
        page (int, optional): 页码. Defaults to 1.
        page_size (int, optional): 每页显示数量. Defaults to 10.
        blog_manager (BlogManager, optional): 博客管理对象. Defaults to Depends(get_blog_manager).

    Returns:
        dict: 包含分页信息的字典
    """
    logger.info(f'分页参数：{page}--{pageSize}')
    blogs = blog_manager.get_blog_by_page(
        page,
        pageSize,
        keyword=keyword,
        sort_by=sortBy,
        sort_order=sortOrder,
        category_id=categoryId,
        tag_id=tagId,
    )
    return ok(data=blogs, msg="获取成功")


# 删除指定博客
@router.delete("/{blog_id}", response_model=ApiResponse[None])
def delete_blog(
    blog_id: int, expected_revision: int = Query(ge=0),
    _current_user=Depends(require_admin), _write_guard=Depends(require_blog_writes_open),
    blog_manager: BlogManager = Depends(get_blog_manager),
):
    if not authoring_result(blog_manager.delete_blog, blog_id, expected_revision):
        raise HTTPException(404, "文章不存在或已删除")
    return ok(data=None, msg="删除成功")


@router.put("/{blog_id}", response_model=ApiResponse[None])
def update_blog(
    blog_id: int,
    blog: BlogCreate,
    _current_user=Depends(require_admin),
    _write_guard=Depends(require_blog_writes_open),
    blog_manager: BlogManager = Depends(get_blog_manager),
):
    if not authoring_result(blog_manager.update_blog, blog_id, blog, author_id(_current_user)):
        return fail(msg="博客不存在", code=BLOG_NOT_FOUND)
    return ok(data=None, msg="更新成功")
