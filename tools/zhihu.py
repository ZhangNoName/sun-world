"""Local CLI for the upstream JSON bridge and Zhihu question pages."""

import argparse
import json
import subprocess
import sys

from zhihu_auth import (
    cookie_file,
    import_cookie,
    read_cookie,
    upstream_dir,
    upstream_env,
)
from zhihu_question import SITE, login, read_question, resource_id


def arguments(argv):
    parser = argparse.ArgumentParser(prog="zhihu", description="知乎本地试用工具")
    commands = parser.add_subparsers(dest="command", required=True)

    def command(name, description, tool=None, param=None):
        sub = commands.add_parser(name, help=description, description=description)
        sub.set_defaults(tool=tool)
        if param:
            sub.add_argument(param)
        sub.add_argument("--json", action="store_true", help="输出 JSON")
        return sub

    sign_in = command("login", "在 CLI 专用浏览器中登录知乎")
    command("cookie-import", "在本机窗口手动导入自己的知乎 Cookie，验证通过后保存")
    question = command("question", "按页面顺序读取回答", param="target")
    question.add_argument(
        "--save", action="store_true", help="将读取结果保存在本机阅读库"
    )
    reader = commands.add_parser("reader", help="打开本机阅读库，查看回答和收藏")
    reader.add_argument("--no-open", action="store_true", help="只打印本机地址")
    reader.add_argument("--port", type=int, default=8765, help="本机端口，默认 8765")
    mode = question.add_mutually_exclusive_group()
    mode.add_argument("--html", help="离线读取已保存的 UTF-8 问题页")
    mode.add_argument(
        "--interactive", action="store_true", help="打开专用浏览器窗口供手动验证"
    )
    for sub in (sign_in, question):
        sub.add_argument("--browser", choices=["msedge", "chrome"], default="msedge")
    question.add_argument("--format", choices=["text", "md", "json"], default="text")
    question.add_argument(
        "--auth",
        choices=["cookie", "browser"],
        help="在线默认读取已导入的 Cookie，browser 使用专用浏览器配置",
    )
    question.add_argument(
        "--full", action="store_true", help="展示页面中的完整可见文本"
    )
    command("doctor", "检查上游连接和登录状态", "zhihu_health_check")
    search = command("search", "搜索知乎", "zhihu_search", "query")
    search.add_argument(
        "--kind", choices=["general", "question", "people"], default="general"
    )
    search.add_argument("--offset", type=int, default=0)
    hot = command("hot", "热搜", "zhihu_search_hot")
    command("suggest", "搜索建议", "zhihu_search_suggest", "query")
    for kind in ("answer", "article"):
        command(kind, "读取单篇回答或文章", "zhida_fetch_zhihu", "target")
    fetch = command("collect", "按关键词搜索并阅读", "zhihu_search_and_fetch", "query")
    monitor = command("monitor", "一次查询多个话题", "zhihu_monitor_topics")
    monitor.add_argument("topics", nargs="+")
    command("author", "搜索作者", "zhida_at_search", "query")
    command("sessions", "列出直答历史", "zhida_list_sessions")
    command("session", "读取直答会话", "zhida_get_session", "session_id")
    ask = command("ask", "调用知乎直答，会消耗额度并留下记录", "zhida_ask", "question")
    ask.add_argument(
        "--confirm", action="store_true", required=True, help="确认发起直答"
    )
    for sub in (question, hot, search, fetch, monitor):
        sub.add_argument("--limit", type=int, default=10, help="数量上限 1–20，默认 10")
    args = parser.parse_args(argv)
    if args.command == "question":
        if args.html and args.auth == "cookie":
            parser.error("--html 离线读取不需要 Cookie")
        if not args.html and args.auth is None:
            args.auth = "cookie"
    if not 1 <= getattr(args, "limit", 1) <= 20 or getattr(args, "offset", 0) < 0:
        parser.error("limit 需要在 1–20 之间，offset 不能为负数")
    return args


def request(args):
    params = {
        k: v
        for k, v in vars(args).items()
        if k in ("query", "kind", "offset", "topics", "question", "session_id")
    }
    if args.command in ("answer", "article"):
        item = resource_id(args.target, args.command)
        params["url"] = (
            f"{SITE}/answer/{item}"
            if args.command == "answer"
            else f"https://zhuanlan.zhihu.com/p/{item}"
        )
    if args.command in ("search", "collect", "monitor"):
        key = {"search": "limit", "collect": "max_items", "monitor": "max_items_per"}
        params[key[args.command]] = args.limit
    return {"tool": args.tool, "args": params}


def bridge(payload):
    entry = upstream_dir() / "mcp_server.py"
    if not entry.is_file():
        raise ValueError(
            "找不到上游 mcp_server.py，请将 ZHIHU_MCP_DIR 设为可信上游目录的绝对路径"
        )
    proc = subprocess.run(
        [sys.executable, "-I", "-X", "utf8", str(entry), "--cli"],
        input=json.dumps(payload),
        capture_output=True,
        encoding="utf-8",
        cwd=entry.parent,
        env=upstream_env(),
        timeout=120,
        check=False,
    )
    if proc.returncode:
        raise ValueError("上游进程异常退出，请检查 Python 版本与上游依赖")
    try:
        reply = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise ValueError("上游未返回有效 JSON") from exc
    if (
        not isinstance(reply, dict)
        or reply.get("ok") is not True
        or "result" not in reply
    ):
        raise ValueError("上游调用失败，请用 doctor 检查授权，并确认网络与资源可用")
    result = reply["result"]
    expected_type = (
        list
        if payload["tool"]
        in ("zhihu_search_hot", "zhihu_search_suggest", "zhida_list_sessions")
        else dict
    )
    if not isinstance(result, expected_type):
        raise TypeError("上游返回的结果类型与预期不符")
    if payload["tool"] == "zhihu_health_check":
        valid = result.get("live_ok") is True
        status = "valid" if valid else "unverified"
        if not valid:
            if not cookie_file().is_file():
                status = "missing"
            elif result.get("http_status") in (403, 429):
                status = "restricted"
            elif result.get("http_status") == 401:
                status = "unauthorized"
        return {"connected": True, "authenticated": valid, "status": status}
    return result


def render_question(result, args):
    md = args.format == "md"
    print(("# " if md else "") + result["title"])
    print(result["url"])
    print(
        f"\n读取 {len(result['answers'])} 条 · 共 {result['total'] if result['total'] is not None else '未知'} 条"
    )
    for i, item in enumerate(result["answers"], 1):
        author = item["author"] or "未知作者"
        votes, comments = (
            item[k] if item[k] is not None else "—" for k in ("votes", "comments")
        )
        print(f"\n{'## ' if md else ''}{i}. {author} · {votes} 赞同 · {comments} 评论")
        print(f"\n{item['url']}\n")
        content = item["content"]
        print(content if args.full or len(content) <= 140 else content[:140] + "…")


def main(argv):
    args = arguments(argv)
    if args.command == "reader":
        from zhihu_reader import serve

        return serve(args.port, not args.no_open)
    as_json = args.json or getattr(args, "format", None) == "json"
    try:
        if args.command == "login":
            result = login(args.browser)
        elif args.command == "cookie-import":
            result = import_cookie()
        elif args.command == "question":
            result = read_question(
                resource_id(args.target, "question"),
                args.limit,
                args.html,
                args.interactive,
                args.browser,
                cookies=read_cookie() if args.auth == "cookie" else None,
            )
            if args.save:
                from zhihu_library import save_question

                save_question(result)
            if len(result["answers"]) < args.limit:
                print(
                    f"本次只读取到 {len(result['answers'])} 条回答。", file=sys.stderr
                )
        else:
            result = bridge(request(args))
            if args.command == "hot":
                result = result[: args.limit]
        if as_json:
            print(json.dumps(result, ensure_ascii=False))
        elif args.command == "login":
            print(
                "已启动专用浏览器。关闭专用窗口后可运行 question <问题ID> --auth browser 验证登录。"
            )
        elif args.command == "cookie-import":
            print("已通过上游在线验证并保存。运行 doctor 可重新检测。")
        elif args.command == "question":
            render_question(result, args)
        elif args.command == "doctor":
            reasons = {
                "valid": "上游确认登录有效。",
                "missing": "未找到 Cookie 文件，请运行 cookie-import。",
                "unauthorized": "知乎拒绝授权，请检查登录是否已过期。",
                "restricted": "知乎限制了本次请求，请稍后再试。",
                "unverified": "本次未能确认登录，请检查网络和知乎页面。",
            }
            print("上游 CLI 已连接。" + reasons[result["status"]])
        elif args.command in ("answer", "article", "ask"):
            print(
                result.get("answer_markdown") or result.get("content_text") or "无正文"
            )
        else:
            print(json.dumps(result, ensure_ascii=False, indent=2))
        return 1 if args.command == "doctor" and not result["authenticated"] else 0
    except (OSError, ValueError, TypeError, subprocess.TimeoutExpired) as exc:
        message = (
            str(exc)
            if isinstance(exc, (ValueError, TypeError))
            else "文件读取或上游进程失败，请检查路径和超时"
        )
        print(
            json.dumps({"error": message}, ensure_ascii=False) if as_json else message,
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
