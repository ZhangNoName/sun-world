"""Explicit chat commands backed by the installed offline 观象 JSON CLI."""

import asyncio
import json
import os
import re
import signal
import subprocess
import sysconfig
from contextlib import aclosing
from pathlib import Path
from time import monotonic

from .errors import AiDomainError


PREFIX = "/观象"
USAGE = (
    "在「/观象」后输入一种算例：\n\n"
    "- 八字 2005-12-23 08:37 Asia/Shanghai\n"
    "- 易经 9 7 7 7 7 7（从初爻到上爻）\n"
    "- 黄历 2026-11-25\n\n"
    "日期使用公历。省略出生时刻会保留未知时辰；默认时区为 Asia/Shanghai。"
)
DATE = r"[0-9]{4}-[0-9]{2}-[0-9]{2}"
CLOCK = r"[0-9]{2}:[0-9]{2}(?::[0-9]{2})?"
ZONE = r"[A-Za-z][A-Za-z0-9_+\-]*(?:/[A-Za-z0-9_+\-]+)*"
MAX_OUTPUT = 1024 * 1024
ENGINE_TIMEOUT_SECONDS = 10
CLEANUP_TIMEOUT_SECONDS = 1
COMMAND_CONTEXT = "请查看观象的计算结果。"


def is_metaphysics_command(message: str) -> bool:
    return message.lstrip().startswith(PREFIX)


def _parse(message):
    # Normalize whitespace so the slash palette and a hand-typed command agree.
    words = message.lstrip().removeprefix(PREFIX).split()
    if not words or len(message) > 256:
        return None
    kind, *values = words
    arguments = " ".join(values)
    if kind == "易经" and re.fullmatch(r"[6-9](?: [6-9]){5}", arguments):
        return "iching", {"lines": [int(value) for value in values]}
    if kind == "黄历":
        match = re.fullmatch(rf"({DATE})(?: ({ZONE}))?", arguments)
        if match:
            date, zone = match.groups()
            return "daily", {"date": date, "timezone": zone or "Asia/Shanghai"}
    if kind == "八字":
        match = re.fullmatch(
            rf"({DATE})(?: ({CLOCK}))?(?: ({ZONE}))?(?: fold=([01]))?", arguments
        )
        if match:
            date, clock, zone, fold = match.groups()
            return "bazi", {
                "calendar": "solar", "date": date, "time": clock,
                "timezone": zone or "Asia/Shanghai",
                **({"fold": int(fold)} if fold is not None else {}),
            }
    return None


def _summarize(module, data):
    if module == "iching":
        moving = "、".join(map(str, data["changing_lines"])) or "无"
        return (f"本卦：{data['original']['name']}（第 {data['original']['king_wen_number']} 卦）\n\n"
                f"动爻：{moving}（自下而上）\n\n"
                f"变卦：{data['changed']['name']}（第 {data['changed']['king_wen_number']} 卦）")
    if module == "daily":
        almanac = next(m for m in data["fortune"]["methods"] if m["id"] == "almanac")
        details = almanac["data"]
        if not all(isinstance(value, str) and value.strip() for value in (details["lunar_date"], almanac["summary"])):
            raise _unavailable()
        for entries in (details["yi"], details["ji"]):
            if not isinstance(entries, list) or not all(isinstance(item, str) and item.strip() for item in entries):
                raise _unavailable()
        return (f"{data['date']} · {data['timezone']}\n\n"
                f"农历{details['lunar_date']} · {almanac['summary']}\n\n"
                f"传统宜：{'、'.join(details['yi'])}\n\n传统忌：{'、'.join(details['ji'])}")
    candidates = data["candidates"]
    values = []
    for position, label in (("year", "年柱"), ("month", "月柱"), ("day", "日柱"), ("hour", "时柱")):
        # The engine's stable_pillars also compares ten-god metadata. Here we
        # display only the gan-zhi, which can stay fixed across a day change.
        names = {item["chart"]["pillars"][position]["gan_zhi"] for item in candidates}
        unknown_hour = data["status"] == "unknown_time" and position == "hour"
        name = names.pop() if len(names) == 1 and not unknown_hour else "待定"
        values.append(f"{label} {name}")
    summary = " · ".join(values)
    if data["status"] != "exact":
        summary += f"\n\n本次有 {len(candidates)} 个候选盘，以上列出共同柱位。"
    return summary + f"\n\n采用 {data['input']['timezone']} 民用时，零点换日。"


async def _run_engine(module, payload):
    binary = "metaphysics.exe" if os.name == "nt" else "metaphysics"
    executable = Path(os.environ.get("SUN_WORLD_METAPHYSICS_CLI_PATH") or
                      Path(sysconfig.get_path("scripts")) / binary)
    if not executable.is_absolute():
        raise _unavailable()
    try:
        proc = await asyncio.create_subprocess_exec(
            executable, module, "--input", "-",
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            start_new_session=os.name == "posix",
            env={
                **{key: os.environ[key] for key in ("PATH", "SYSTEMROOT") if key in os.environ},
                "PYTHONIOENCODING": "utf-8",
            },
        )
    except (OSError, ValueError) as error:
        raise _unavailable() from error
    try:
        async with asyncio.timeout(ENGINE_TIMEOUT_SECONDS):
            proc.stdin.write(json.dumps(payload).encode("ascii"))
            proc.stdin.close()
            try:
                await proc.stdout.readexactly(MAX_OUTPUT + 1)
            except asyncio.IncompleteReadError as end:
                await proc.wait()
                return proc.returncode, end.partial
            raise _unavailable()
    except BaseException as error:
        await _terminate_engine(proc)
        if isinstance(error, TimeoutError):
            raise AiDomainError("METAPHYSICS_TIMEOUT", "观象计算超时，请稍后重试。", status_code=503) from error
        raise


async def _terminate_engine(proc):
    # The configured executable can be a launcher. Its child may own stdout
    # even after the launcher exits, so signal the group regardless of returncode.
    if os.name == "posix":
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    elif proc.returncode is None:
        taskkill = Path(os.environ["SYSTEMROOT"], "System32", "taskkill.exe")
        try:
            await asyncio.to_thread(
                subprocess.run, [taskkill, "/PID", str(proc.pid), "/T", "/F"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                timeout=CLEANUP_TIMEOUT_SECONDS,
            )
        except (OSError, subprocess.TimeoutExpired):
            pass
        if proc.returncode is None:
            try:
                proc.kill()
            except ProcessLookupError:
                pass
    try:
        async with asyncio.timeout(CLEANUP_TIMEOUT_SECONDS):
            while await proc.stdout.read(64 * 1024):
                pass
            await proc.wait()
    except TimeoutError:
        pass


class MetaphysicsReply:
    """Produce the same text stream as a chat provider without a model request."""

    def __init__(self, command: str):
        self.command = command

    async def stream(self, _messages):
        parsed = _parse(self.command)
        if parsed is None:
            yield USAGE
            return
        module, payload = parsed
        code, stdout = await _run_engine(module, payload)
        try:
            reply = json.loads(stdout)
            if reply["schema_version"] != "1.0":
                raise _unavailable()
            if code == 2 and reply.get("ok") is False and reply["error"]["code"] == "INVALID_INPUT":
                raise AiDomainError("METAPHYSICS_INPUT", str(reply["error"]["message"]), status_code=422)
            if code != 0 or reply.get("ok") is not True or reply.get("module") != module:
                raise _unavailable()
            if module == "daily" and any(reply["data"][key] != payload[key] for key in ("date", "timezone")):
                raise _unavailable()
            summary = _summarize(module, reply["data"])
        except (ValueError, KeyError, TypeError, StopIteration) as error:
            raise _unavailable() from error
        yield "观象计算结果\n\n" + summary + "\n\n以上为传统历法与符号研习资料。"


def _unavailable():
    return AiDomainError("METAPHYSICS_UNAVAILABLE", "观象引擎暂不可用，请检查服务端安装与配置。", status_code=503)


class MetaphysicsAvailability:
    """Share one real almanac compatibility check per API worker per minute."""

    def __init__(self):
        self._lock = asyncio.Lock()
        self._expires_at = 0.0
        self._available = False

    async def check(self) -> bool:
        async with self._lock:
            if monotonic() >= self._expires_at:
                try:
                    reply = MetaphysicsReply("/观象 黄历 2000-01-01")
                    async with aclosing(reply.stream([])) as stream:
                        await anext(stream)
                except (AiDomainError, OSError):
                    self._available = False
                else:
                    self._available = True
                self._expires_at = monotonic() + 60
            return self._available
