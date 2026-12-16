#!/usr/bin/env python3
"""Create a temporary Sun World API access-cookie jar using a terminal login."""

import getpass
import http.cookiejar
import json
import os
import sys
import tempfile
import urllib.error
import urllib.request

API = "https://api.sunworld.site"
ORIGIN = "https://sunworld.site"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class SessionError(Exception):
    pass


def create_session(username, password):
    jar = http.cookiejar.MozillaCookieJar()
    opener = urllib.request.build_opener(
        NoRedirect(), urllib.request.HTTPCookieProcessor(jar)
    )
    login = urllib.request.Request(
        API + "/auth/login",
        data=json.dumps({"username": username, "password": password}).encode(),
        headers={"Content-Type": "application/json", "Origin": ORIGIN},
    )
    with opener.open(login, timeout=20) as response:
        response.read()
    for cookie in list(jar):
        if cookie.name != "access_token":
            jar.clear(cookie.domain, cookie.path, cookie.name)
    if not list(jar):
        raise SessionError("登录未返回 access_token Cookie。")
    with opener.open(API + "/user/me", timeout=20) as response:
        user = json.load(response).get("data") or {}
    if not any(
        str(role.get("code", "")).strip().lower() == "admin"
        for role in user.get("roles", [])
        if isinstance(role, dict)
    ):
        raise SessionError("当前会话没有管理员权限。")
    return jar


def main():
    if len(sys.argv) != 1 or not sys.stdin.isatty():
        print("请在交互终端运行 python3 login.py，账号和密码通过提示输入。", file=sys.stderr)
        return 2
    try:
        username = input("Sun World 管理员账号：").strip()
        password = getpass.getpass("密码（输入时隐藏）：")
        if not username or not password:
            raise SessionError("账号和密码不能为空。")
        jar = create_session(username, password)
        fd, path = tempfile.mkstemp(prefix="sun-world-blog-", suffix=".cookies")
        os.close(fd)
        try:
            jar.save(path, ignore_discard=True)
        except OSError:
            os.unlink(path)
            raise
        print(path)
    except urllib.error.HTTPError as error:
        print(f"Sun World 认证失败，HTTP {error.code}。", file=sys.stderr)
        return 1
    except SessionError as error:
        print(error, file=sys.stderr)
        return 1
    except (ValueError, OSError) as error:
        print(f"无法创建发布会话（{type(error).__name__}）。", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
