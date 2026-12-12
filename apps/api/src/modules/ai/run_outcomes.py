"""Content-free terminal outcomes for ordinary chat, separate from Agent billing."""
from __future__ import annotations

import asyncio
import re
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from threading import BoundedSemaphore, Lock
from time import monotonic
from typing import Literal
from uuid import uuid4

from loguru import logger
from pydantic import BaseModel
from pymysql.err import OperationalError

from .errors import AiDomainError


_DAY = timedelta(hours=24)
_STAMP = "%Y%m%d%H%M%S%f"
_CURSOR = re.compile(
    r"([0-9]{20})\.([1-9][0-9]{0,19})\.([0-9]{20})\.([1-9][0-9]{0,19})\.([1-9][0-9]{0,19})"
)
_REQUEST_ID = re.compile(r"[a-zA-Z0-9.:_-]{1,128}")
_MAX_SAFE = 2**53 - 1
FailureCode = Literal["AI_PROVIDER_FAILED", "AI_STORAGE_UNAVAILABLE", "AI_INVALID_REQUEST", "AI_INTERNAL_ERROR"]


def _utcnow() -> datetime:
    # MySQL DATETIME(6) has no timezone. Never use the host's local timezone.
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _iso(stamp: datetime) -> str:
    return stamp.replace(tzinfo=timezone.utc).isoformat()


def _failure_code(value: object) -> FailureCode:
    # No exception message or free-form upstream error code is persisted.
    if isinstance(value, str):
        if value in ("AI_STORAGE_UNAVAILABLE", "AI_PROVIDER_STORAGE_UNAVAILABLE"):
            return "AI_STORAGE_UNAVAILABLE"
        if value.startswith("AI_PROVIDER_") or value in (
            "AI_RATE_LIMITED", "AI_MODEL_UNAVAILABLE", "AI_GUEST_PROVIDER_UNAVAILABLE",
        ):
            return "AI_PROVIDER_FAILED"
        if value.startswith(("AI_CONVERSATION_", "AI_ATTACHMENT_", "AI_EDIT_", "AI_INVALID_")) or value in (
            "AI_RESOURCE_NOT_FOUND", "AI_CUSTOM_INSTRUCTIONS_TOO_LARGE", "AI_AUTH_REQUIRED",
            "AI_GUEST_TURN_UNAVAILABLE", "AI_MESSAGE_NOT_EDITABLE", "AI_GUEST_MODEL_NOT_ALLOWED",
            "AI_REASONING_UNSUPPORTED",
        ):
            return "AI_INVALID_REQUEST"
    return "AI_INTERNAL_ERROR"


def _usage(value: object) -> tuple[int | None, int | None]:
    if isinstance(value, dict):
        incoming, outgoing, total = (value.get(k) for k in ("input_tokens", "output_tokens", "total_tokens"))
        if (all(type(n) is int and 0 <= n <= _MAX_SAFE for n in (incoming, outgoing, total))
                and incoming + outgoing == total):
            return incoming, outgoing
    return None, None


@dataclass
class RunUsage:
    """Separate the provider's report from whether the answer can be saved."""

    reported: object = None

    @asynccontextmanager
    async def stream(self, provider, messages):
        chunks = provider.stream(messages)
        try:
            yield chunks
        finally:
            try:
                close = getattr(chunks, "aclose", None)
                if close is not None:
                    await close()
            finally:
                self.reported = getattr(provider, "usage", None)


@dataclass(frozen=True)
class RunOutcome:
    run_id: str
    request_id: str | None
    outcome: Literal["completed", "failed", "cancelled"]
    code: FailureCode | None
    finished_at: datetime
    duration_ms: int
    input_tokens: int | None
    output_tokens: int | None

    @classmethod
    def capture(cls, request_id, outcome, duration_ms, data):
        return cls(
            uuid4().hex, request_id if _REQUEST_ID.fullmatch(request_id) else None,
            outcome, _failure_code(data.get("code")) if outcome == "failed" else None,
            _utcnow(), max(0, round(duration_ms)), *_usage(data.get("usage")),
        )


class AiRunFailure(BaseModel):
    run_id: str
    request_id: str | None
    code: FailureCode
    finished_at: str
    duration_ms: int


class AiRunOutcomes(BaseModel):
    started_at: str
    ended_at: str
    completed: int
    failed: int
    cancelled: int
    unknown_usage: int
    input_tokens: int | None
    output_tokens: int | None
    failures: list[AiRunFailure]
    next_cursor: str | None
    incomplete: bool = False


def _decode(cursor: str, now: datetime):
    match = _CURSOR.fullmatch(cursor)
    if match:
        try:
            end, high, last, key, count = match.groups()
            end, last = (datetime.strptime(s, _STAMP) for s in (end, last))
            high, key = int(high), int(key)
            if (now - timedelta(hours=1) <= end <= now + timedelta(seconds=5)
                    and end - _DAY <= last < end and key <= high < 2**64):
                return end, high, last, key, int(count)
        except ValueError:
            pass
    raise AiDomainError("AI_OUTCOMES_CURSOR_INVALID", "Refresh the statistics to load more failures.")


class MySqlRunOutcomes:
    """One bounded background writer per API process. Reads share the normal DB pool."""

    def __init__(self, mysql, *, capacity=128):
        self.mysql = mysql
        self._slots = BoundedSemaphore(capacity)
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ai-outcomes")
        self._lock = Lock()
        self._last = None
        self._last_loss = None
        self._prune_at = 0
        self._since_prune = 0

    def _lost(self):
        with self._lock:
            self._last_loss = _utcnow()
        logger.warning("AI outcome write unavailable. Recent totals may be incomplete.")

    def record(self, item: RunOutcome):
        # Never hold an SSE response or a conversation lease waiting for the DB.
        if not self._slots.acquire(blocking=False):
            self._lost()
            return
        try:
            with self._lock:
                self._last = self._executor.submit(self._write, item)
        except RuntimeError:
            self._slots.release()
            self._lost()

    def _write(self, item: RunOutcome):
        try:
            try:
                self._insert(item)
            except OperationalError as error:
                if not error.args or error.args[0] not in (1205, 1213, 2006, 2013):
                    raise
                # One retry for deadlock, lock timeout or a lost connection.
                # A lost commit acknowledgement must not create a second run.
                self._insert(item)
            self._prune()
        except Exception:
            self._lost()
        finally:
            self._slots.release()

    def _insert(self, item: RunOutcome):
        self.mysql.execute(
            "INSERT INTO ai_run_outcomes "
            "(run_id,request_id,outcome,code,finished_at,duration_ms,input_tokens,output_tokens) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s,%s) ON DUPLICATE KEY UPDATE run_id=run_id",
            (item.run_id, item.request_id, item.outcome, item.code, item.finished_at,
             item.duration_ms, item.input_tokens, item.output_tokens),
        )

    def _prune(self):
        self._since_prune += 1
        if monotonic() < self._prune_at and self._since_prune < 128:
            return
        self._prune_at = monotonic() + 60
        self._since_prune = 0
        try:
            self.mysql.execute(
                "DELETE FROM ai_run_outcomes WHERE finished_at < %s ORDER BY finished_at LIMIT 512",
                (_utcnow() - timedelta(days=7),),
            )
        except Exception:
            logger.warning("AI outcome retention cleanup failed.")

    async def close(self):
        with self._lock:
            self._executor.shutdown(wait=False)
            last = self._last
        if last is not None:
            _, pending = await asyncio.wait([asyncio.wrap_future(last)], timeout=2)
            if pending:
                self._executor.shutdown(wait=False, cancel_futures=True)
                self._lost()

    def snapshot(self, cursor: str | None = None, limit: int = 20) -> AiRunOutcomes:
        now = _utcnow()
        position = _decode(cursor, now) if cursor is not None else None
        if not 0 <= limit <= 50 or (limit == 0 and position):
            raise AiDomainError("AI_OUTCOMES_LIMIT_INVALID", "Invalid failure page size.")
        try:
            with self.mysql.unit_of_work(isolation_level="REPEATABLE READ") as tx:
                # Freeze both ends of the window and exclude late arrivals with
                # older timestamps. A repeated failure time uses the ID as tie-breaker.
                if position:
                    end, high, last, key, expected_count = position
                else:
                    end = now
                    high = tx.fetch_one("SELECT COALESCE(MAX(id),0) AS high FROM ai_run_outcomes")["high"]
                window = (end - _DAY, end, high)
                sums = tx.fetch_one(
                    "SELECT COUNT(CASE WHEN outcome='completed' THEN 1 END) AS completed, "
                    "COUNT(CASE WHEN outcome='failed' THEN 1 END) AS failed, "
                    "COUNT(CASE WHEN outcome='cancelled' THEN 1 END) AS cancelled, "
                    "COUNT(*) - COUNT(input_tokens) AS unknown_usage, "
                    "SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens "
                    "FROM ai_run_outcomes WHERE finished_at >= %s AND finished_at < %s AND id <= %s",
                    window,
                )
                rows = []
                if limit and sums["failed"]:
                    seek = "AND (finished_at < %s OR (finished_at = %s AND id < %s)) " if position else ""
                    args = (last, last, key) if position else ()
                    rows = tx.fetch_all(
                        "SELECT id,run_id,request_id,code,finished_at,duration_ms FROM ai_run_outcomes "
                        "WHERE outcome='failed' AND finished_at >= %s AND finished_at < %s AND id <= %s "
                        + seek + "ORDER BY finished_at DESC,id DESC LIMIT %s",
                        (*window, *args, limit + 1),
                    )
        except Exception:
            raise AiDomainError("AI_OUTCOMES_UNAVAILABLE", "Run statistics are unavailable.", status_code=503) from None

        # MySQL may assign an ID before committing. If such an older transaction
        # became visible between pages, do not join two different result sets.
        count = sums["completed"] + sums["failed"] + sums["cancelled"]
        if position and expected_count != count:
            raise AiDomainError("AI_OUTCOMES_CHANGED", "Refresh the statistics before paging.", status_code=409)
        next_cursor = None
        if len(rows) > limit:
            row = rows[limit - 1]
            next_cursor = f"{end:{_STAMP}}.{high}.{row['finished_at']:{_STAMP}}.{row['id']}.{count}"
        with self._lock:
            incomplete = self._last_loss is not None and end - _DAY <= self._last_loss < end
        return AiRunOutcomes(
            started_at=_iso(end - _DAY), ended_at=_iso(end), **sums, incomplete=incomplete,
            failures=[
                AiRunFailure(run_id=r["run_id"], request_id=r["request_id"], code=r["code"],
                             finished_at=_iso(r["finished_at"]), duration_ms=r["duration_ms"])
                for r in rows[:limit]
            ],
            next_cursor=next_cursor,
        )
