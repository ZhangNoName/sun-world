"""Read answer cards in page order, independently of the upstream MCP."""

import os
import re
import shutil
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup

SITE = "https://www.zhihu.com"
PROFILE_SELECTOR = (
    ".AppHeader-profileEntry .Avatar, .AppHeader-profileAvatar, "
    ".AppHeader-userInfo .Avatar, header button[aria-label*='的主页']"
)


def profile_dir(channel):
    base = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".local/share"))
    path = (base / "sun-world" / "zhihu-browser" / channel).resolve()
    if path.is_relative_to(Path(__file__).resolve().parents[1]):
        raise ValueError("浏览器配置目录必须位于仓库外")
    return path


@contextmanager
def browser_page(channel, interactive, cookies=None):
    from playwright.sync_api import Error, sync_playwright

    with sync_playwright() as pw:
        options = {
            "channel": channel,
            "headless": not interactive,
            "chromium_sandbox": True,
        }
        try:
            if cookies is None:
                directory = profile_dir(channel)
                directory.mkdir(mode=0o700, parents=True, exist_ok=True)
                context = pw.chromium.launch_persistent_context(
                    directory, accept_downloads=False, **options
                )
            else:
                browser = pw.chromium.launch(**options)
                context = browser.new_context(accept_downloads=False)
                context.add_cookies(
                    [
                        {
                            "name": name,
                            "value": value,
                            "url": SITE + "/",
                            "secure": True,
                            "httpOnly": True,
                            "sameSite": "Lax",
                        }
                        for name, value in cookies.items()
                    ]
                )
        except Error as exc:
            raise ValueError(
                "无法启动浏览器，请检查安装或关闭同一 CLI 的专用窗口再试"
            ) from exc
        try:
            yield context.pages[0] if context.pages else context.new_page()
        except Error as exc:
            raise ValueError("浏览器窗口已关闭或网页加载失败，请重试") from exc
        finally:
            context.close()
            if cookies is not None:
                browser.close()


def logged_in(page):
    return (
        urlsplit(page.url).netloc == "www.zhihu.com"
        and page.locator(PROFILE_SELECTOR).filter(visible=True).count() > 0
    )


def browser_executable(channel):
    if sys.platform == "win32":
        relative = {
            "msedge": "Microsoft/Edge/Application/msedge.exe",
            "chrome": "Google/Chrome/Application/chrome.exe",
        }[channel]
        for key in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"):
            if os.environ.get(key):
                candidate = Path(os.environ[key]) / relative
                if candidate.is_file():
                    return str(candidate)
    else:
        executable = shutil.which(
            "microsoft-edge" if channel == "msedge" else "google-chrome"
        )
        if executable:
            return executable
    raise ValueError("未找到浏览器，请检查安装或指定 --browser chrome")


def login(channel):
    # Leave sign-in entirely to the user in a normal browser window.
    directory = profile_dir(channel)
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    print(
        "请在知乎完成登录，然后关闭专用窗口。登录状态由下一次 question 请求确认。",
        file=sys.stderr,
    )
    proc = subprocess.run(
        [
            browser_executable(channel),
            f"--user-data-dir={directory}",
            "--new-window",
            f"{SITE}/signin",
        ],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
    )
    if proc.returncode:
        raise ValueError("未能正常打开专用浏览器，请检查安装和窗口占用情况")
    return {"browser": channel, "opened": True}


def resource_id(value, kind):
    if re.fullmatch(r"[1-9][0-9]*", value):
        return value
    url = urlsplit(value)
    routes = {
        "question": r"/question/([1-9][0-9]*)/?",
        "answer": r"/(?:question/[0-9]+/)?answer/([1-9][0-9]*)/?",
        "article": r"/p/([1-9][0-9]*)/?",
    }
    hosts = {"www.zhihu.com", "zhihu.com"}
    if kind == "article":
        hosts.add("zhuanlan.zhihu.com")
    match = re.fullmatch(routes[kind], url.path)
    if url.scheme != "https" or url.netloc not in hosts or not match:
        raise ValueError(f"请提供有效的知乎 {kind} ID 或 HTTPS 链接")
    return match[1]


def text(node):
    return node.get_text(strip=True).replace("\u200b", "").strip() if node else ""


def count(label):
    match = re.search(r"(\d[\d,]*(?:\.\d+)?)\s*(万)?", label)
    if not match:
        return None
    return round(float(match[1].replace(",", "")) * (10000 if match[2] else 1))


def answer_text(body):
    if body is None:
        return ""
    # Inline emphasis and links belong in their surrounding paragraph.
    for element in body.select("script, style, noscript"):
        element.decompose()
    for element in body.select("br"):
        element.replace_with("\n")
    for element in body.select("p, div, li, pre, h1, h2, h3, h4, blockquote, tr"):
        element.insert_before("\n")
        element.insert_after("\n")
    lines = body.get_text().replace("\u200b", "").splitlines()
    return "\n".join(line.strip() for line in lines if line.strip())


def parse_question(html, qid, limit):
    soup = BeautifulSoup(html, "html.parser")
    url = f"{SITE}/question/{qid}"
    title = text(soup.select_one("h1.QuestionHeader-title") or soup.select_one("h1"))
    total = count(
        text(
            soup.select_one(
                ".List-headerText, .QuestionAnswers-answerCount, #QuestionAnswers-answers h4"
            )
        )
    )
    answers = {}
    for card in soup.select(".AnswerItem"):
        link = card.select_one(
            '.ContentItem-time a[href*="/answer/"]'
        ) or card.select_one('a[href*="/answer/"]')
        if not link:
            continue
        target = urlsplit(urljoin(SITE, link["href"]))
        match = re.fullmatch(rf"/question/{qid}/answer/([0-9]+)/?", target.path)
        if not match or target.netloc != "www.zhihu.com" or match[1] in answers:
            continue
        body = card.select_one(".RichContent-inner .RichText") or card.select_one(
            ".RichContent-inner, .RichText"
        )
        author = text(card.select_one(".AuthorInfo-name"))
        if not author:
            author = next(
                (text(a) for a in card.select(".UserLink-link") if text(a)), None
            )
        vote_button = card.select_one(
            ".VoteButton:not(.VoteButton--down), .VoteButton--up, .Voters"
        )
        comments = next(
            (text(b) for b in card.select("button") if "评论" in text(b)), ""
        )
        answers[match[1]] = {
            "id": match[1],
            "url": SITE + target.path,
            "author": author,
            "votes": count(text(vote_button)),
            "comments": 0 if "添加评论" in comments else count(comments),
            "time": text(link),
            "content": answer_text(body),
        }
        if len(answers) == limit:
            break
    if not title or (not answers and total != 0):
        raise ValueError("未读到该问题的回答，请检查链接、登录验证或页面结构")
    return {
        "id": qid,
        "title": title,
        "url": url,
        "total": total,
        "answers": list(answers.values()),
    }


def read_question(
    qid, limit, html_path=None, interactive=False, channel="msedge", *, cookies=None
):
    if html_path:
        return parse_question(
            Path(html_path).read_text(encoding="utf-8-sig"), qid, limit
        )

    from playwright.sync_api import Error, TimeoutError

    with browser_page(channel, interactive, cookies) as page:
        try:
            page.goto(
                f"{SITE}/question/{qid}", wait_until="domcontentloaded", timeout=25000
            )
            links = page.locator('.AnswerItem .ContentItem-time a[href*="/answer/"]')
            if interactive:
                print(
                    "如有提示，请在新窗口手动登录或验证。最多等待 3 分钟。",
                    file=sys.stderr,
                )
            try:
                links.first.wait_for(
                    state="attached", timeout=180000 if interactive else 15000
                )
            except TimeoutError as exc:
                if "安全验证" in page.title() or "/account/unhuman" in page.url:
                    raise ValueError(
                        "等待安全验证超时，请重试或用 --html 读取已保存的问题页"
                        if interactive
                        else "知乎需要安全验证，请使用 --interactive 在窗口中手动完成"
                    ) from exc
                if "/signin" in page.url or "登录" in page.title():
                    raise ValueError(
                        "知乎需要登录，请使用 --interactive 在窗口中手动完成"
                    ) from exc
                if page.get_by_text(re.compile(r"^0\s*个回答$")).count():
                    return parse_question(page.content(), qid, limit)
                raise ValueError(
                    "没有找到回答卡片，请用 --interactive 检查网页，或用 --html 读取已保存的网页"
                ) from exc
            authenticated = logged_in(page)
            # Hydration can replace the last card while it is being scrolled.
            # Scroll the page and wait for another permalink instead.
            for _ in range(limit):
                before = links.count()
                if before >= limit or before == 0:
                    break
                for retry in range(2):
                    if retry:
                        page.keyboard.press("PageUp")
                    page.keyboard.press("End")
                    try:
                        links.nth(before).wait_for(state="attached", timeout=5000)
                        break
                    except TimeoutError:
                        continue
                else:
                    break
            result = parse_question(page.content(), qid, limit)
            result["authenticated"] = authenticated or logged_in(page)
            return result
        except Error as exc:
            raise ValueError(
                "知乎页面未加载完成，请用 --interactive 手动验证，或用 --html 读取已保存的网页"
            ) from exc
