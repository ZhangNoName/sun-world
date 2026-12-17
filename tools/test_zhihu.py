import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from zhihu import arguments, main, request
from zhihu_auth import cookie_file, parse_cookie, validate_and_save
from zhihu_question import browser_page, parse_question, profile_dir, resource_id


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
