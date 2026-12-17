"""Loopback-only reader for locally saved Zhihu answers."""

import json
import secrets
import shutil
import subprocess
import sys
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock

from playwright.sync_api import Error as BrowserError
from zhihu_auth import read_cookie
from zhihu_comments import read_comments
from zhihu_library import (
    comment_snapshot,
    list_answers,
    save_comments,
    save_question,
    set_favorite,
)
from zhihu_question import read_question, resource_id

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "tools/zhihu-reader/dist"
ROUTES = {
    "/": ("index.html", "text/html"),
    "/reader.css": ("reader.css", "text/css"),
    "/book.svg": ("../book.svg", "image/svg+xml"),
    "/reader.js": ("reader.js", "text/javascript"),
}


def ensure_assets():
    """Build only the loopback UI. Reuse the bundle for offline reading."""
    inputs = [
        ROOT / "apps/web/src/modules/zhihu-reader",
        ROOT / "apps/web/src/styles/design-tokens.css",
        ROOT / "apps/web/vite.zhihu.config.ts",
        ROOT / "pnpm-lock.yaml",
        *(
            ROOT / "packages" / package / "src"
            for package in ("icons", "base-ui", "ui")
        ),
    ]
    outputs = [ASSETS / name for name in ("index.html", "reader.js", "reader.css")]
    if all(path.is_file() for path in outputs):
        built = min(path.stat().st_mtime_ns for path in outputs)
        if not any(
            file.stat().st_mtime_ns > built
            for path in inputs
            for file in (path.rglob("*") if path.is_dir() else [path])
            if file.is_file()
        ):
            return
    corepack = shutil.which("corepack")
    if (
        not corepack
        or subprocess.run(
            [corepack, "pnpm", "-s", "build:zhihu-reader"], cwd=ROOT, check=False
        ).returncode
    ):
        raise ValueError(
            "阅读页构建失败，请在项目根目录执行 corepack pnpm install --frozen-lockfile 后重试"
        )


class Reader(ThreadingHTTPServer):
    def __init__(self, port):
        ensure_assets()
        super().__init__(("127.0.0.1", port), Handler)
        self.host = f"127.0.0.1:{self.server_port}"
        self.origin = f"http://{self.host}"
        self.token = secrets.token_hex(32)
        self.fetch_lock = Lock()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def send(self, status, payload, mime="application/json"):
        if mime == "application/json":
            payload = json.dumps(payload, ensure_ascii=False)
        body = payload.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; "
            "frame-ancestors 'none'; form-action 'none'",
        )
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.headers.get("Host") != self.server.host:
            return self.send(403, {"error": "仅限本机访问"})
        if self.path not in ROUTES:
            return self.send(404, {"error": "无此页面"})
        name, mime = ROUTES[self.path]
        asset = (ASSETS / name).read_text(encoding="utf-8")
        if self.path == "/":
            asset = asset.replace("__READER_TOKEN__", self.server.token)
        self.send(200, asset, mime)

    def do_POST(self):
        if (
            self.headers.get("Host") != self.server.host
            or self.headers.get("Origin") != self.server.origin
            or self.headers.get("X-Reader") != self.server.token
            or self.headers.get_content_type() != "application/json"
        ):
            return self.send(403, {"error": "请刷新本机阅读页后重试"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 4096:
                raise ValueError
            params = json.loads(self.rfile.read(size))
            if not isinstance(params, dict):
                raise TypeError
        except (ValueError, TypeError, RecursionError):
            return self.send(400, {"error": "请求格式无效"})
        try:
            if self.path == "/api/answers":
                result = list_answers()
            elif self.path == "/api/favorite":
                result = set_favorite(params.get("id"), params.get("favorite"))
            elif self.path == "/api/comments":
                result = self.fetch_comments(params)
            elif self.path == "/api/question":
                result = self.fetch_question(params)
            else:
                return self.send(404, {"error": "无此操作"})
        except (ValueError, TypeError) as exc:
            return self.send(400, {"error": str(exc)})
        except (OSError, BrowserError, OverflowError):
            return self.send(500, {"error": "操作失败，请检查本机文件或网络连接"})
        self.send(200, result)

    def fetch_comments(self, params):
        answer_id = params.get("id")
        question, snapshot = comment_snapshot(answer_id)
        if snapshot is not None and params.get("refresh") is not True:
            return snapshot
        if not self.server.fetch_lock.acquire(blocking=False):
            raise ValueError("正在读取其他内容，请稍后再试")
        try:
            items = read_comments(question, answer_id, read_cookie())
            return save_comments(answer_id, items)
        finally:
            self.server.fetch_lock.release()

    def fetch_question(self, params):
        target, limit = params.get("target"), params.get("limit", 10)
        if (
            not isinstance(target, str)
            or type(limit) is not int
            or not 1 <= limit <= 20
        ):
            raise ValueError("请提供问题链接或 ID，数量应在 1 到 20 之间")
        qid = resource_id(target.strip(), "question")
        if not self.server.fetch_lock.acquire(blocking=False):
            raise ValueError("正在读取其他内容，请稍后重试")
        try:
            result = read_question(qid, limit, cookies=read_cookie())
            if not result["answers"]:
                raise ValueError("该问题暂时没有回答")
            save_question(result)
            return {"count": len(result["answers"]), "question": qid}
        finally:
            self.server.fetch_lock.release()


def serve(port, open_browser):
    if not 0 <= port <= 65535:
        print("请使用 0 到 65535 之间的端口", file=sys.stderr)
        return 1
    try:
        with Reader(port) as server:
            print(f"本机阅读库 {server.origin}/  按 Ctrl+C 退出", flush=True)
            if open_browser:
                webbrowser.open(server.origin + "/")
            server.serve_forever()
    except ValueError as exc:
        print(exc, file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        pass
    except OSError:
        print("无法启动阅读库，请用 --port 0 自动选择可用端口", file=sys.stderr)
        return 1
    return 0
