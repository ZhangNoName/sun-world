"""Local, manually supplied Zhihu session. Never read a browser's profile."""

import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path


def upstream_dir():
    base = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".local/share"))
    directory = Path(os.environ.get("ZHIHU_MCP_DIR", base / "sun-world" / "zhihu-mcp"))
    if not directory.is_absolute():
        raise ValueError("ZHIHU_MCP_DIR 必须为绝对路径")
    return directory.resolve()


def upstream_env():
    return {
        k: os.environ[k]
        for k in ("SystemRoot", "TEMP", "TMP", "HOME", "USERPROFILE")
        if k in os.environ
    }


def cookie_file():
    path = upstream_dir() / "cookie.txt"
    if path.is_symlink() or path.is_relative_to(Path(__file__).resolve().parents[1]):
        raise ValueError("Cookie 文件必须位于项目外的上游目录，不能是符号链接")
    return path


def parse_cookie(raw):
    header = re.sub(r"^cookie:[ \t]*", "", raw.strip(), flags=re.IGNORECASE)
    if not re.fullmatch(r"[ -~]{1,16384}", header):
        raise ValueError("需要单行知乎 Cookie，请勿输入整段请求")
    fields = {}
    for pair in header.split(";"):
        if not pair.strip():
            continue
        name, sep, value = pair.strip().partition("=")
        name = name.strip()
        value = value.strip()
        if not sep or not re.fullmatch(r"[A-Za-z0-9!#$%&'*+.^_~|\x60-]+", name):
            raise ValueError(
                "请只输入单行 Cookie 请求头的值，各项用分号隔开，不要输入完整请求"
            )
        if name in fields and fields[name] != value:
            raise ValueError(
                "同名 Cookie 的值有冲突，请只使用同一条知乎请求中的 Cookie"
            )
        fields[name] = value
    if not fields.get("z_c0") or not fields.get("d_c0"):
        raise ValueError("缺少上游要求的登录字段，请检查知乎登录状态")
    return fields


def read_cookie():
    path = cookie_file()
    if not path.is_file():
        raise ValueError("未导入 Cookie，请先运行 cookie-import")
    return parse_cookie(path.read_text(encoding="utf-8"))


def validate_and_save(raw):
    fields = parse_cookie(raw)
    path = cookie_file()
    if not (path.parent / "cookie_admin.py").is_file():
        raise ValueError("上游缺少 cookie_admin.py")
    header = "; ".join(f"{k}={v}" for k, v in fields.items())
    # Pass the input to the upstream checker only via a private pipe. Never
    # forward its account details, error bodies or diagnostics to the CLI.
    checker = (
        "import os,sys; sys.path.insert(0,os.getcwd()); "
        "from cookie_admin import live_check; "
        "result=live_check(sys.stdin.read()); "
        "sys.exit(0 if result.get('live_ok') is True else 1)"
    )
    proc = subprocess.run(
        [sys.executable, "-I", "-X", "utf8", "-c", checker],
        cwd=path.parent,
        env=upstream_env(),
        input=header,
        encoding="utf-8",
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        timeout=35,
        check=False,
    )
    if proc.returncode:
        raise ValueError("上游未确认登录，未保存。请检查登录、网络或安全验证。")

    # Match the upstream client's fixed location. Do not retain plaintext backups.
    fd, name = tempfile.mkstemp(dir=path.parent, prefix="cookie.txt.")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            file.write(header)
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)
    return {"saved": True, "authenticated": True}


def import_cookie():
    from tkinter import Tk, messagebox, simpledialog

    path = cookie_file()
    root = Tk()
    root.withdraw()
    try:
        title = "Sun World · 知乎 CLI 本地导入"
        while True:
            value = simpledialog.askstring(
                title,
                "仅输入本人一条知乎请求中的 Cookie 值，输入内容会隐藏。\n"
                "将交给本机 zhihu-mcp 向知乎及知乎直答验证。\n"
                "验证通过后将明文保存并替换下列文件，不保留备份。\n"
                f"{path}\n不希望保存可直接取消。",
                show="*",
                parent=root,
            )
            if not value:
                raise ValueError("已取消，未保存")
            try:
                return validate_and_save(value)
            except ValueError as exc:
                if not messagebox.askretrycancel(title, str(exc), parent=root):
                    raise
    finally:
        root.destroy()
