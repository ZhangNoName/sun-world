"""Content-free, bounded process-lifetime AI run metrics; never a billing ledger."""
from collections import deque
from datetime import datetime, timezone
from threading import Lock
from time import monotonic
from contextlib import aclosing

from loguru import logger
from pydantic import BaseModel

from src.core.audit_log import audit_log
from src.core.request_context import get_request_id
from .run_outcomes import RunOutcome, RunUsage


class AiRunMetricsSnapshot(BaseModel):
    started_at: str
    started: int
    active: int
    completed: int
    failed: int
    cancelled: int
    sample_count: int
    p95_duration_ms: float


class AiRunMetrics:
    def __init__(self):
        self.lock = Lock()
        self.started_at = datetime.now(timezone.utc).isoformat()
        self.counts = dict(started=0, active=0, completed=0, failed=0, cancelled=0)
        self.durations = deque(maxlen=500)

    def start(self):
        with self.lock:
            self.counts["started"] += 1
            self.counts["active"] += 1

    def finish(self, outcome, duration):
        with self.lock:
            self.counts["active"] -= 1
            self.counts[outcome] += 1
            self.durations.append(round(duration, 2))

    def snapshot(self):
        with self.lock:
            values = sorted(self.durations)
            return AiRunMetricsSnapshot(
                started_at=self.started_at, **self.counts, sample_count=len(values),
                p95_duration_ms=values[max(0, (len(values) * 95 + 99) // 100 - 1)] if values else 0,
            )


ai_run_metrics = AiRunMetrics()


async def observe_run(events, metrics=None, *, outcomes=None, usage: RunUsage | None = None):
    metrics = metrics or ai_run_metrics
    metrics.start()
    started = monotonic()
    outcome = "cancelled"
    finished = False

    replayed = False
    request_id = get_request_id()

    def finish(data=None) -> float:
        nonlocal finished
        finished = True
        duration = (monotonic() - started) * 1000
        metrics.finish(outcome, duration)
        if outcomes is not None and not replayed:
            try:
                # Retain no content, upstream messages, or provider configuration.
                fields = {"code": (data or {}).get("code"), "usage": (data or {}).get("usage")}
                if usage is not None and usage.reported is not None:
                    fields["usage"] = usage.reported
                outcomes.record(RunOutcome.capture(request_id, outcome, duration, fields))
            except Exception:
                logger.warning("AI outcome capture failed.")
        audit_log.record(
            "ai_run_" + outcome,
            severity="error" if outcome == "failed" else "info",
            request_id=request_id, duration_ms=duration,
        )
        return duration

    try:
        async with aclosing(events):
            async for event in events:
                if event.type in {"run.started", "message.completed"} and getattr(event, "data", {}).get("replayed") is True:
                    replayed = True
                if not finished and event.type in {"message.completed", "run.failed"}:
                    outcome = "completed" if event.type == "message.completed" else "failed"
                    duration = finish(event.data)
                    if outcome == "completed":
                        event.data["duration_ms"] = round(duration)
                yield event
    except Exception:
        outcome = "failed"
        raise
    finally:
        if not finished:
            finish()
