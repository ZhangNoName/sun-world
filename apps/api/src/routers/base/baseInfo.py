from typing import List

from fastapi import APIRouter, Depends, HTTPException
from loguru import logger
from app_instance import app
from src.controller.base_manage import BaseManager
from src.controller.tag_manage import TagManager
from src.core.response import ok, fail
from src.core.response import ApiResponse
from src.core.error_codes import COMMON_INTERNAL_ERROR, COMMON_NOT_FOUND
from src.type.blog_type import Category
from src.type.tag_type import TagBase
from src.type.type import BlogStats

router = APIRouter(prefix="/base",tags=["基础信息"])
# 注入 BlogManager 依赖
def get_tag_manager() -> TagManager:
    if not hasattr(app, 'blog'):
        raise HTTPException(status_code=500, detail="Tag manager not initialized")
    return app.tag
def get_base_manager() -> BaseManager:
    if not hasattr(app, 'base'):
        raise HTTPException(status_code=500, detail="Base manager not initialized")
    return app.base
@router.get("/", tags=["基础信息"], response_model=ApiResponse[BlogStats])
def base_info(base_manager: BaseManager = Depends(get_base_manager)):
    """
    获取博客的统计信息，包括文章数、种类数、标签数和总浏览量。
    """
    try:
        return ok(data=base_manager.get_base_info(), msg="获取统计数据成功")
    except Exception:
        logger.error("获取博客统计信息失败")
        return fail(msg="获取统计数据失败", code=COMMON_INTERNAL_ERROR)


@router.get("/blog/category", tags=["基础信息"],description="获取博客的种类列表",summary="博客种类列表", response_model=ApiResponse[List[Category]])
async def get_blog_category(tag_manager: TagManager = Depends(get_tag_manager)):
    """
    获取博客的种类列表
    """
    res = tag_manager.get_category()
    if not res:
        return fail(msg="获取category失败", code=COMMON_NOT_FOUND)
    return ok(data=res, msg="获取category列表成功")
@router.get("/blog/tag", tags=["基础信息"] ,description="获取博客的tag列表",summary="博客tag列表", response_model=ApiResponse[List[TagBase]])
async def get_tag_list(tag_manager: TagManager = Depends(get_tag_manager)):
    """
    获取博客的tag列表
    """
    res = tag_manager.get_tag()
    return ok(data=res, msg="获取Tag列表成功")
