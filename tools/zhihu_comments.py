"""Read the first page shown when opening an answer's comment panel."""

import re
from urllib.parse import urlsplit

from bs4 import BeautifulSoup
from playwright.sync_api import TimeoutError as BrowserTimeout
from zhihu_question import SITE, answer_text, browser_page


def visible_comments(rows, *, with_replies=True):
    if not isinstance(rows, list):
        raise TypeError("知乎评论格式发生变化，请查看原文")
    comments = []
    seen = set()
    for item in rows:
        if not isinstance(item, dict) or not item.get("id"):
            raise ValueError("无法识别评论，请查看原文")
        key = str(item["id"])
        if key in seen or any(
            item.get(flag)
            for flag in (
                "is_delete",
                "collapsed",
                "reviewing",
                "is_visible_only_to_myself",
            )
        ):
            continue
        seen.add(key)
        author = item.get("author") or {}
        html = item.get("content") or ""
        if not isinstance(author, dict) or not isinstance(html, str):
            raise TypeError("无法读取评论内容，请查看原文")
        soup = BeautifulSoup(html, "html.parser")
        for image in soup.select("img"):
            image.replace_with(image.get("alt") or "[图片]")
        content = answer_text(soup)
        if not content:
            continue
        comments.append(
            {
                "id": key,
                "author": str(author.get("name") or "匿名用户"),
                "content": content,
                "likes": item.get("like_count")
                if type(item.get("like_count")) is int
                else None,
                "created": item.get("created_time")
                if type(item.get("created_time")) is int
                else None,
                "replies": visible_comments(
                    item.get("child_comments") or [], with_replies=False
                )
                if with_replies
                else [],
            }
        )
    return comments


def parse_comments(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise TypeError("未能读取评论，请查看原文")
    rows = payload["data"]
    comments = visible_comments(rows)
    if not comments and (
        rows
        or not isinstance(payload.get("paging"), dict)
        or payload["paging"].get("is_end") is not True
    ):
        raise ValueError("未读到可展示的评论，请查看原文")
    return comments


def read_comments(question, answer, cookies):
    if not all(re.fullmatch(r"[1-9][0-9]*", value) for value in (question, answer)):
        raise ValueError("回答编号无效")
    path = f"/question/{question}/answer/{answer}"
    endpoint = f"/api/v4/comment_v5/answers/{answer}/root_comment"

    def matches(response):
        url = urlsplit(response.url)
        return (
            url.scheme == "https"
            and url.netloc == "www.zhihu.com"
            and url.path == endpoint
        )

    with browser_page("msedge", False, cookies) as page:
        try:
            page.goto(SITE + path, wait_until="domcontentloaded", timeout=25000)
            card = (
                page.locator(".AnswerItem")
                .filter(has=page.locator(f'.ContentItem-time a[href*="{path}"]'))
                .first
            )
            button = (
                card.locator("button")
                .filter(has_text=re.compile(r"(?:条评论|添加评论|^\s*评论$)"))
                .first
            )
            button.wait_for(state="visible", timeout=12000)
            with page.expect_response(matches, timeout=15000) as event:
                button.click(timeout=7000)
            response = event.value
            if response.status in (401, 403, 429):
                raise ValueError("知乎限制了本次评论访问，请稍后再试或去知乎查看")
            if not response.ok:
                raise ValueError("知乎评论暂时无法加载，请稍后再试")
            try:
                payload = response.json()
            except ValueError as exc:
                raise ValueError("未能识别评论，请在知乎检查登录和验证状态") from exc
            return parse_comments(payload)
        except BrowserTimeout as exc:
            raise ValueError("评论加载超时，请打开原文检查登录或验证状态") from exc
