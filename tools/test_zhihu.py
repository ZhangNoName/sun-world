import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread
from unittest.mock import patch

from zhihu import arguments, main, request
from zhihu_auth import cookie_file, parse_cookie, validate_and_save
from zhihu_comments import parse_comments
from zhihu_library import (
    comment_snapshot,
    library_path,
    list_answers,
    save_question,
    set_favorite,
)
from zhihu_question import browser_page, parse_question, profile_dir, resource_id
from zhihu_reader import Reader


def card(number, qid="123"):
    return f"""
    <div class="AnswerItem">
      <div class="AuthorInfo-name">作者{number}</div>
      <div class="RichContent-inner"><span class="RichText"><p>甲</p><p>乙</p></span></div>
      <div class="ContentItem-time"><a href="/question/{qid}/answer/{number}">今天</a></div>
      <button class="VoteButton--up">赞同 1.2 万</button><button>42 条评论</button>
    </div>"""


def run_cli(*argv):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        code = main(argv)
    return code, out.getvalue(), err.getvalue()


class TestZhihu(unittest.TestCase):
    def test_doctor_reports_only_safe_status(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(os.environ, {"ZHIHU_MCP_DIR": tmp}),
            patch("zhihu.subprocess.run") as run,
        ):
            (Path(tmp) / "mcp_server.py").touch()
            run.return_value.returncode = 0
            for status, expected in (
                (None, "missing"),
                (401, "unauthorized"),
                (403, "restricted"),
                (429, "restricted"),
                (-1, "unverified"),
                (200, "valid"),
            ):
                if status:
                    cookie_file().touch()
                run.return_value.stdout = json.dumps(
                    {
                        "ok": True,
                        "result": {
                            "http_status": status,
                            "live_ok": status == 200,
                            "reason": "private",
                        },
                    }
                )
                code, out, err = run_cli("doctor", "--json")
                self.assertEqual(code, 0 if status == 200 else 1)
                self.assertEqual(json.loads(out)["status"], expected)
                self.assertNotIn("private", out + err)

    def test_question_auth_defaults(self):
        with (
            patch("zhihu.read_cookie", return_value={"demo": "mock"}) as load,
            patch("zhihu.read_question", return_value={"answers": []}) as read,
        ):
            self.assertEqual(run_cli("question", "123", "--json")[0], 0)
            self.assertEqual(read.call_args.kwargs["cookies"], {"demo": "mock"})
            for mode in (["--auth", "browser"], ["--html", "sample.html"]):
                self.assertEqual(run_cli("question", "123", *mode, "--json")[0], 0)
                self.assertIsNone(read.call_args.kwargs["cookies"])
            load.assert_called_once_with()

    def test_cookie_validation_and_replacement(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(os.environ, {"ZHIHU_MCP_DIR": tmp}),
        ):
            path = cookie_file()
            script = path.with_name("cookie_admin.py")
            script.write_text(
                "def live_check(raw):\n"
                "    print(raw)\n"
                "    return {'live_ok': raw.endswith('sample==')}\n",
                encoding="utf-8",
            )
            code, _, err = run_cli("question", "123", "--auth", "cookie")
            self.assertEqual(code, 1)
            self.assertIn("cookie-import", err)
            path.write_text("previous", encoding="utf-8")
            with self.assertRaises(ValueError):
                validate_and_save("z_c0=bad; d_c0=invalid")
            self.assertEqual(path.read_text(), "previous")
            self.assertTrue(
                validate_and_save("Cookie: z_c0=mock; d_c0=sample==")["saved"]
            )
            self.assertEqual(path.read_text(), "z_c0=mock; d_c0=sample==")
            self.assertEqual(list(path.parent.glob("cookie.txt.*")), [])
            with patch("zhihu.read_question", return_value={"answers": []}) as read:
                for item in ("sample==", "changed"):
                    path.write_text(f"z_c0=mock; d_c0={item}", encoding="utf-8")
                    code, out, err = run_cli(
                        "question", "123", "--auth", "cookie", "--json"
                    )
                    self.assertEqual(code, 0)
                    self.assertEqual(read.call_args.kwargs["cookies"]["d_c0"], item)
                    self.assertNotIn(item, out + err)

    def test_cookie_repeated_pairs_and_empty_separators(self):
        self.assertEqual(
            parse_cookie("Cookie: d_c0=x; ; z_c0=mock==; d_c0=x; pref+id=1;;"),
            {"z_c0": "mock==", "d_c0": "x", "pref+id": "1"},
        )

    def test_invalid_cookie_is_not_echoed(self):
        for raw in (
            "z_c0=mock",
            "z_c0=mock; d_c0=x\nX-Test: x",
            "d_c0=x; z_c0=mock; d_c0=y",
        ):
            with self.assertRaises(ValueError) as error:
                parse_cookie(raw)
            self.assertNotIn("mock", str(error.exception))

    @unittest.skipUnless(
        os.environ.get("ZHIHU_TEST_EDGE") == "1", "requires local Edge"
    )
    def test_cookie_context_is_isolated(self):
        with (
            patch("zhihu_question.profile_dir") as profile,
            browser_page("msedge", False, {"test_only": "sample"}) as page,
        ):
            profile.assert_not_called()
            ctx = page.context
            self.assertEqual(len(ctx.cookies("https://www.zhihu.com/question/123")), 1)
            for url in (
                "https://other.test/",
                "http://www.zhihu.com/",
                "https://other.zhihu.com/",
            ):
                self.assertFalse(ctx.cookies(url))

    def test_profiles_outside_repo(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(os.environ, {"LOCALAPPDATA": tmp}),
        ):
            self.assertEqual(
                profile_dir("msedge"),
                Path(tmp).resolve() / "sun-world/zhihu-browser/msedge",
            )
            self.assertNotEqual(profile_dir("msedge"), profile_dir("chrome"))
        with (
            patch.dict(os.environ, {"LOCALAPPDATA": str(Path(__file__).parent)}),
            self.assertRaises(ValueError),
        ):
            profile_dir("msedge")

    def test_login_uses_normal_browser_and_does_not_claim_success(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(os.environ, {"LOCALAPPDATA": tmp}),
            patch("zhihu_question.browser_executable", return_value="edge"),
            patch("zhihu_question.subprocess.run") as run,
        ):
            run.return_value.returncode = 0
            code, out, _ = run_cli("login", "--json")
            self.assertEqual(code, 0)
            self.assertEqual(json.loads(out), {"browser": "msedge", "opened": True})
            self.assertEqual(
                run.call_args.args[0],
                [
                    "edge",
                    f"--user-data-dir={profile_dir('msedge')}",
                    "--new-window",
                    "https://www.zhihu.com/signin",
                ],
            )

    @unittest.skipUnless(
        os.environ.get("ZHIHU_TEST_EDGE") == "1", "requires local Edge"
    )
    def test_browser_profile_survives_restart(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(os.environ, {"LOCALAPPDATA": tmp}),
        ):
            for attempt in range(2):
                with browser_page("msedge", False) as page:
                    page.route(
                        "**/*",
                        lambda route: route.fulfill(
                            content_type="text/html",
                            body="""<title>test</title><script>
                        document.title = localStorage.getItem('sample') || 'new'
                        localStorage.setItem('sample', 'saved')
                        </script>""",
                        ),
                    )
                    page.goto("https://example.test/")
                    self.assertEqual(page.title(), "saved" if attempt else "new")

    @unittest.skipUnless(
        os.environ.get("ZHIHU_TEST_EDGE") == "1", "requires local Edge"
    )
    def test_browser_loads_another_page_without_network(self):
        from playwright.sync_api import Page

        first = "".join(card(i) for i in range(1, 6))
        second = "".join(card(i) for i in range(6, 11))
        html = f"""<!doctype html><meta charset="utf-8">
            <style>.AnswerItem {{height:500px}}</style>
            <h1>滚动示例</h1><h4 class="List-headerText">30 个回答</h4>{first}
            <script>
              addEventListener("scroll", () => {{
                if (innerHeight + scrollY >= document.body.scrollHeight - 2) {{
                  document.body.insertAdjacentHTML("beforeend", {json.dumps(second)});
                }}
              }});
            </script>"""
        original = Page.goto

        def local_page(page, url, **kwargs):
            page.route(
                "**/*", lambda route: route.fulfill(body=html, content_type="text/html")
            )
            return original(page, url, **kwargs)

        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(os.environ, {"LOCALAPPDATA": tmp}),
            patch.object(Page, "goto", local_page),
        ):
            code, out, err = run_cli(
                "question", "123", "--auth", "browser", "--limit", "10", "--json"
            )
        self.assertEqual((code, err), (0, ""))
        self.assertEqual(
            [a["id"] for a in json.loads(out)["answers"]],
            [str(i) for i in range(1, 11)],
        )

    def test_links(self):
        qid = "2116234623311206103"
        self.assertEqual(
            resource_id(f"https://www.zhihu.com/question/{qid}?x=1", "question"), qid
        )
        for wrong in (
            "0",
            "https://other.test/question/1",
            "https://www.zhihu.com/question/2/answer/3",
        ):
            with self.assertRaises(ValueError):
                resource_id(wrong, "question")

    def test_preserves_order_and_filters_unrelated_content(self):
        html = '<h1>测试</h1><h4 class="List-headerText">2,001 个回答</h4>'
        html += (
            card(9) + card(1, "456") + "<div>广告</div>" + card(9) + card(5) + card(4)
        )
        result = parse_question(html, "123", 2)
        self.assertEqual(result["total"], 2001)
        self.assertEqual([a["id"] for a in result["answers"]], ["9", "5"])
        answer = result["answers"][0]
        self.assertEqual((answer["votes"], answer["comments"]), (12000, 42))
        self.assertEqual(answer["content"], "甲\n乙")

    def test_avatar_link_and_vote_buttons(self):
        html = "<h1>测试</h1>" + card(1).replace(
            '<div class="AuthorInfo-name">',
            '<a class="UserLink-link"><img></a><div class="AuthorInfo-name">',
        ).replace('class="VoteButton--up"', 'class="VoteButton"')
        answer = parse_question(html.replace("作者1", "作者1\u200b"), "123", 1)[
            "answers"
        ][0]
        self.assertEqual((answer["author"], answer["votes"]), ("作者1", 12000))

    def test_blocked_is_not_empty_success(self):
        with self.assertRaises(ValueError):
            parse_question("<h1>进入知乎</h1>", "123", 10)
        self.assertEqual(
            parse_question(
                '<h1>测试</h1><h4 class="List-headerText">0 个回答</h4>', "123", 10
            )["answers"],
            [],
        )

    def test_offline_cli(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "question.html"
            path.write_text(
                "<h1>测试</h1>" + "".join(card(i) for i in range(1, 12)),
                encoding="utf-8",
            )
            args = ("question", "123", "--html", str(path))
            code, out, err = run_cli(*args, "--json")
            self.assertEqual((code, err), (0, ""))
            self.assertEqual(len(json.loads(out)["answers"]), 10)
            code, out, err = run_cli(*args, "--limit", "12", "--format", "md")
            self.assertIn("## 11. 作者11", out)
            self.assertIn("11 条", err)

    def test_mapping(self):
        self.assertEqual(
            request(arguments(["search", "红果", "--limit", "3"])),
            {
                "tool": "zhihu_search",
                "args": {"query": "红果", "limit": 3, "kind": "general", "offset": 0},
            },
        )
        self.assertEqual(
            request(arguments(["answer", "123"]))["args"],
            {"url": "https://www.zhihu.com/answer/123"},
        )
        self.assertEqual(
            request(arguments(["monitor", "甲", "乙"]))["args"]["max_items_per"], 10
        )

    def test_invalid_options(self):
        for args in (["question", "123", "--limit", "0"], ["ask", "test"]):
            with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                arguments(args)

    def test_actual_subprocess_protocol(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(os.environ, {"ZHIHU_MCP_DIR": tmp}),
        ):
            script = Path(tmp) / "mcp_server.py"
            script.write_text(
                "import sys,json\n"
                "assert sys.argv[1:] == ['--cli']\n"
                "payload = json.load(sys.stdin)\n"
                "print(json.dumps({'ok': True, 'result': payload['args']}))\n",
                encoding="utf-8",
            )
            code, out, err = run_cli("search", "测试 & | 中文", "--json")
            self.assertEqual((code, err), (0, ""))
            self.assertEqual(json.loads(out)["query"], "测试 & | 中文")
            script.write_text(
                """print('{"ok": false, "error": "private detail"}')""",
                encoding="utf-8",
            )
            code, out, err = run_cli("hot", "--json")
            self.assertEqual((code, out), (1, ""))
            self.assertNotIn("private detail", err)
            self.assertIn("error", json.loads(err))


class TestReader(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        local = patch.dict(os.environ, {"LOCALAPPDATA": tmp.name})
        local.start()
        self.addCleanup(local.stop)
        self.folder = Path(tmp.name)
        self.question = parse_question("<h1>示例</h1>" + card(1) + card(2), "123", 2)

    def start_reader(self):
        server = Reader(0)
        self.addCleanup(server.server_close)
        thread = Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.03}, daemon=True
        )
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        return server

    def test_comments_only_include_visible_text_and_one_level_of_replies(self):
        child = {
            "id": "2",
            "content": "楼中楼",
            "author": {"name": "小林", "token": "private"},
        }
        row = {
            "id": "1",
            "content": "<p>甲<b>乙</b><script>private</script></p>",
            "like_count": 2,
            "child_comments": [child],
        }
        hidden = [
            dict(child, id=index + 10, **{flag: True})
            for index, flag in enumerate(
                ("is_delete", "collapsed", "reviewing", "is_visible_only_to_myself")
            )
        ]
        rows = parse_comments({"data": [row, row, *hidden]})
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["content"], "甲乙")
        self.assertEqual(rows[0]["replies"][0]["author"], "小林")
        self.assertNotIn("private", str(rows))
        self.assertEqual(parse_comments({"data": [], "paging": {"is_end": True}}), [])
        for invalid in ({"error": "blocked"}, {"data": hidden}, {"data": []}):
            with self.assertRaises((TypeError, ValueError)):
                parse_comments(invalid)

    def test_comments_require_saved_answer_and_cache_per_answer(self):
        save_question(self.question)
        server = self.start_reader()
        headers = {
            "Origin": server.origin,
            "X-Reader": server.token,
            "Content-Type": "application/json",
        }

        def fetch(answer_id, refresh=False):
            conn = HTTPConnection(server.host, timeout=3)
            self.addCleanup(conn.close)
            conn.request(
                "POST",
                "/api/comments",
                json.dumps({"id": answer_id, "refresh": refresh}),
                headers,
            )
            response = conn.getresponse()
            return response.status, json.loads(response.read())

        with (
            patch(
                "zhihu_reader.read_cookie", return_value={"demo": "mock"}
            ) as credentials,
            patch("zhihu_reader.read_comments") as read,
        ):
            self.assertEqual(fetch("3")[0], 400)
            credentials.assert_not_called()
            read.return_value = [{"content": "示例"}]
            status, first = fetch("1")
            self.assertEqual(status, 200)
            self.assertEqual(fetch("1"), (200, first))
            read.assert_called_once_with("123", "1", {"demo": "mock"})
            credentials.assert_called_once()
            read.side_effect = ValueError("访问受限")
            self.assertEqual(fetch("1", True)[0], 400)
            self.assertEqual(fetch("1"), (200, first))
            self.assertIsNone(comment_snapshot("2")[1])

    def test_save_opt_in_and_inline_text(self):
        path = self.folder / "example.html"
        path.write_text(
            "<h1>示例</h1>"
            + card(1).replace("甲", "你好<strong>世界</strong>。<br>下一行"),
            encoding="utf-8",
        )
        args = ("question", "123", "--html", str(path), "--json")
        self.assertEqual(run_cli(*args)[0], 0)
        self.assertFalse(library_path().exists())
        code, out, _ = run_cli(*args, "--save")
        self.assertEqual(code, 0)
        self.assertEqual(
            json.loads(out)["answers"][0]["content"], "你好世界。\n下一行\n乙"
        )
        self.assertEqual(list_answers()[0]["content"], "你好世界。\n下一行\n乙")

    def test_refresh_same_answer_keeps_bookmark_and_older_answers(self):
        save_question(self.question)
        set_favorite("1", True)
        first = self.question["answers"][0]
        first.update(votes=9000, content="")
        save_question(dict(self.question, answers=[first]))
        a, b = list_answers()
        self.assertEqual((a["votes"], a["content"], b["id"]), (9000, "甲\n乙", "2"))
        self.assertTrue(a["favorite"])
        set_favorite("1", False)
        self.assertIsNone(list_answers()[0]["favorite"])
        self.assertEqual(len(list_answers()), 2)
        with self.assertRaises(ValueError):
            set_favorite("9", True)

    def test_reader_rejects_foreign_and_malformed_requests(self):
        server = self.start_reader()
        headers = {
            "Origin": server.origin,
            "X-Reader": server.token,
            "Content-Type": "application/json",
        }
        with patch("zhihu_reader.read_cookie") as credentials:
            for changes, status in [
                ({"Origin": "https://example.org"}, 403),
                ({"Host": "example.org"}, 403),
                ({"X-Reader": ""}, 403),
                ({}, 400),
            ]:
                conn = HTTPConnection(server.host, timeout=3)
                self.addCleanup(conn.close)
                conn.request(
                    "POST",
                    "/api/question",
                    json.dumps({"target": "https://example.org/question/1"}),
                    headers | changes,
                )
                self.assertEqual(conn.getresponse().status, status)
            credentials.assert_not_called()

    @unittest.skipUnless(os.environ.get("ZHIHU_TEST_EDGE") == "1", "需要本机 Edge")
    def test_reader_question_menu_shows_tooltip_only_for_overflow(self):
        from playwright.sync_api import sync_playwright

        title = "很长的问题标题" * 9 + "ABC" * 18 + "？"
        save_question(dict(self.question, title=title))
        server = self.start_reader()
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge", chromium_sandbox=True)
            page = browser.new_page()
            page.set_default_timeout(4500)
            for width in (873, 390):
                page.set_viewport_size({"width": width, "height": 889})
                page.goto(server.origin)
                page.wait_for_selector(".entry")
                trigger = page.get_by_role("combobox", name="按问题筛选")
                # Radix hides the trigger from the accessibility tree while open.
                radius = "el => getComputedStyle(el).borderTopLeftRadius"
                control_radius = trigger.evaluate(radius)
                self.assertEqual(
                    page.locator("#search").evaluate(radius), control_radius
                )
                self.assertEqual(page.locator("#add").evaluate(radius), control_radius)
                trigger.click()
                option = page.get_by_role("option", name=title)
                option.wait_for()
                popup = page.locator('[data-slot="select-content"]')
                self.assertEqual(popup.evaluate(radius), control_radius)
                viewport = popup.locator("[data-radix-select-viewport]")
                self.assertTrue(
                    viewport.evaluate(
                        "el => parseFloat(getComputedStyle(el).paddingLeft) > 0"
                    )
                )
                self.assertTrue(
                    option.evaluate("el => el.scrollWidth <= el.clientWidth")
                )
                short = page.get_by_role("option", name="全部问题")
                tooltip = page.get_by_role("tooltip")
                short.hover()
                self.assertEqual(tooltip.count(), 0)
                self.assertEqual(
                    option.evaluate("el => el.offsetHeight"),
                    short.evaluate("el => el.offsetHeight"),
                )
                option.hover()
                tooltip.wait_for()
                self.assertEqual(tooltip.inner_text(), title)
                bounds = page.locator('[data-slot="tooltip-content"]').bounding_box()
                self.assertGreaterEqual(bounds["x"], 0)
                self.assertLessEqual(bounds["x"] + bounds["width"], width)
                # Move through the spot where the closing tooltip used to jump.
                label = option.locator('[data-slot="tooltip-trigger"]').bounding_box()
                row = short.bounding_box()
                page.mouse.move(
                    label["x"] + label["width"] / 2, row["y"] + row["height"] / 2
                )
                tooltip.wait_for(state="detached")
                self.assertTrue(short.evaluate("el => el === document.activeElement"))
                option.hover()
                tooltip.wait_for()
                self.assertEqual(tooltip.inner_text(), title)
                option.click()
                popup.wait_for(state="hidden")
                tooltip.wait_for(state="hidden")
                self.assertEqual(trigger.inner_text(), title)
                self.assertTrue(
                    trigger.evaluate("el => el.scrollWidth <= el.clientWidth")
                )
                trigger.hover()
                tooltip.wait_for()
                self.assertEqual(tooltip.inner_text(), title)
                trigger.click()
                short.wait_for()
                page.keyboard.press("Home")
                tooltip.wait_for(state="hidden")
                page.keyboard.press("ArrowDown")
                tooltip.wait_for()
                self.assertEqual(tooltip.inner_text(), title)
                page.keyboard.press("Enter")
                popup.wait_for(state="hidden")
                self.assertEqual(trigger.inner_text(), title)
            browser.close()

    @unittest.skipUnless(os.environ.get("ZHIHU_TEST_EDGE") == "1", "需要本机 Edge")
    def test_reader_single_column_questions_and_return_position(self):
        from playwright.sync_api import sync_playwright

        for number in range(10):
            qid = str(200 + number)
            html = f"<h1>问题 {qid}</h1>" + card(100 + number, qid)
            save_question(parse_question(html, qid, 1))
        server = self.start_reader()
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge", chromium_sandbox=True)
            page = browser.new_page()
            page.set_default_timeout(4500)
            for width in (1320, 390):
                page.set_viewport_size({"width": width, "height": 760})
                page.goto(server.origin)
                cards = page.locator("#list .entry")
                cards.first.wait_for()
                self.assertEqual(cards.count(), 10)
                first, second = cards.first.bounding_box(), cards.nth(1).bounding_box()
                self.assertEqual(first["x"], second["x"])
                self.assertGreater(second["y"], first["y"] + first["height"])
                cards.last.scroll_into_view_if_needed()
                top = page.locator(".library").evaluate("el => el.scrollTop")
                self.assertGreater(top, 0)
                cards.last.click()
                page.click("#answers .entry")
                page.wait_for_selector("#reader")
                self.assertTrue(page.is_disabled("#next"))
                self.assertTrue(page.is_disabled("#previous"))
                page.go_back()
                page.click("#back-to-questions")
                cards.last.wait_for()
                self.assertEqual(
                    page.locator(".library").evaluate("el => el.scrollTop"), top
                )
                self.assertTrue(
                    cards.last.locator(".entry-link").evaluate(
                        "el => el === document.activeElement"
                    )
                )
            browser.close()

    @unittest.skipUnless(os.environ.get("ZHIHU_TEST_EDGE") == "1", "需要本机 Edge")
    def test_reader_import_bookmark_restart_search_and_mobile(self):
        from playwright.sync_api import sync_playwright

        self.question["answers"][0]["content"] = "<img src=x>测试文字"
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge", chromium_sandbox=True)
            page = browser.new_page()
            page.set_default_timeout(4500)
            server = self.start_reader()
            page.goto(server.origin)
            page.locator("#empty button").click()
            page.fill("#target", "123")
            with (
                patch("zhihu_reader.read_cookie", return_value={"demo": "mock"}),
                patch("zhihu_reader.read_question", return_value=self.question) as read,
            ):
                page.click("#submit")
                page.wait_for_selector(".entry")
                self.assertEqual(page.locator(".entry").count(), 1)
                self.assertIn("2 条回答", page.inner_text(".entry"))
                self.assertFalse(page.is_visible("#reader"))
                page.click("#list .entry")
                page.click("#answers .entry")
                page.wait_for_selector("#reader")
                read.assert_called_once_with("123", 10, cookies={"demo": "mock"})
            self.assertEqual(page.locator("#content img").count(), 0)
            with (
                patch("zhihu_reader.read_cookie", return_value={}),
                patch("zhihu_reader.read_comments") as comments,
            ):
                comments.return_value = parse_comments(
                    {
                        "data": [
                            {
                                "id": "1",
                                "content": "&lt;img&gt;评论",
                                "child_comments": [{"id": "2", "content": "回复"}],
                            }
                        ]
                    }
                )
                page.click("#open-comments")
                page.wait_for_selector("#comment-list ol li")
                self.assertEqual(page.locator("#comment-list img").count(), 0)
                comments.side_effect = ValueError("访问受限")
                page.click("#refresh-comments")
                page.wait_for_selector("#comment-status.failed")
                self.assertIn("回复", page.inner_text("#comment-list"))
                page.keyboard.press("Escape")
            page.click("#bookmark")
            page.wait_for_selector("#bookmark[aria-pressed=true]")
            server.shutdown()
            server.server_close()
            with patch("zhihu_reader.read_cookie") as credentials:
                page.goto(self.start_reader().origin + "#favorites")
                page.wait_for_selector(".entry")
                self.assertEqual(page.get_attribute("#saved", "aria-pressed"), "true")
                self.assertEqual(page.locator(".entry").count(), 1)
                page.click("#list .entry")
                page.click("#answers .entry")
                self.assertIn("测试文字", page.inner_text("#content"))
                page.click("#bookmark")
                page.wait_for_selector("#empty")
                page.click("#all")
                page.click("#list .entry")
                page.click("#answers .entry")
                page.click("#next")
                self.assertIn("作者2", page.inner_text("#author"))
                page.go_back()
                cards = page.locator("#answers .entry")
                cards.first.wait_for()
                self.assertEqual(cards.count(), 2)
                first, second = cards.first.bounding_box(), cards.nth(1).bounding_box()
                self.assertEqual(first["x"], second["x"])
                self.assertGreater(second["y"], first["y"] + first["height"])
                page.click("#back-to-questions")
                page.fill("#search", "测试文字")
                self.assertEqual(page.locator(".entry").count(), 1)
                page.set_viewport_size({"width": 390, "height": 760})
                page.click("#list .entry")
                page.click("#answers .entry")
                self.assertTrue(page.is_visible("#content"))
                page.click("#open-comments")
                page.wait_for_selector("#comment-list ol li")
                page.get_by_role("button", name="关闭", exact=True).click()
                page.click("#back")
                page.click("#answers [aria-haspopup=dialog]")
                page.wait_for_selector("#comment-list ol li")
                page.keyboard.press("Escape")
                page.click("#answers [aria-pressed=false]")
                page.wait_for_selector("#answers [aria-pressed=true]")
                self.assertFalse(page.is_visible("#reader"))
                page.click("#back-to-questions")
                page.wait_for_selector("#list")
                self.assertEqual(page.input_value("#search"), "测试文字")
                credentials.assert_not_called()
            browser.close()
