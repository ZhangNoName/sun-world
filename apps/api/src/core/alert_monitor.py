"""Opt-in periodic threshold tracking for a single API process."""
import asyncio
import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from typing import Literal
from uuid import uuid4

from loguru import logger
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from src.core.alert_window import MIN_SAMPLES, AlertWindow, alert_collector
from src.core.metrics_alerts import evaluate_metrics_alerts
from src.type.admin_type import AlertAction, AlertActionRecord, AlertIncident, AlertMonitorSnapshot

INTERVAL = 60
STALE_AFTER = 3 * INTERVAL


def expired(at: datetime, now: datetime) -> bool:
    return not 0 <= (now - at).total_seconds() < STALE_AFTER


class AlertConflict(Exception):
    pass


class AlertUnavailable(Exception):
    pass


class MonitorState(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: Literal[1]
    sampled_at: AwareDatetime | None
    evaluated: int = Field(ge=0, le=7)
    incidents: list[AlertIncident] = Field(max_length=7)
    actions: list[AlertActionRecord] = Field(default_factory=list, max_length=50)

    def advance(self, window: AlertWindow, now: datetime):
        request, rum, samples = window.snapshots()
        hits = {
            alert["key"]: alert
            for alert in evaluate_metrics_alerts(request_snapshot=request, rum_snapshot=rum)
        }
        incidents = {item.key: item for item in self.incidents}
        # Only a new qualified observation of the same metric can resolve it.
        for key, count in samples.items():
            previous = incidents.get(key)
            open_incident = previous and previous.recovered_at is None
            if key in hits:
                hit = hits[key]
                escalate = open_incident and previous.severity == "warning" and hit["severity"] == "critical"
                if open_incident and not escalate and not expired(previous.last_hit_at, now):
                    incidents[key] = previous.model_copy(update={**hit, "samples": count, "last_hit_at": now})
                else:
                    # An escalation or a gap requires fresh attention, even on the same incident.
                    incidents[key] = AlertIncident(
                        **hit, samples=count, last_hit_at=now,
                        opened_at=previous.opened_at if open_incident else now,
                    )
            elif open_incident:
                incidents[key] = previous.model_copy(update={"recovered_at": now, "silenced_until": None})
        return MonitorState(
            version=1, sampled_at=now, evaluated=len(samples), incidents=list(incidents.values()),
            actions=self.actions,
        )

    def apply(self, command: AlertAction, actor_id: str, now: datetime):
        incident = next((i for i in self.incidents if i.key == command.key), None)
        if (not incident or incident.recovered_at or incident.version != command.expected_version
                or not self.sampled_at or expired(self.sampled_at, now)
                or expired(incident.last_hit_at, now)):
            raise AlertConflict
        silenced = incident.silenced_until is not None and incident.silenced_until > now
        changes = {"version": uuid4().hex}
        if command.action == "acknowledge":
            if incident.acknowledged_at:
                raise AlertConflict
            changes["acknowledged_at"] = now
        elif command.action == "silence":
            if silenced:
                raise AlertConflict
            changes["silenced_until"] = now + timedelta(minutes=command.minutes)
        else:
            if not silenced:
                raise AlertConflict
            changes["silenced_until"] = None
        record = AlertActionRecord(
            id=uuid4().hex, key=incident.key, label=incident.label, opened_at=incident.opened_at,
            action=command.action, actor_id=actor_id, acted_at=now,
            silenced_until=changes.get("silenced_until"),
        )
        return self.model_copy(update={
            "incidents": [i.model_copy(update=changes) if i is incident else i for i in self.incidents],
            "actions": [record, *self.actions[:49]],
        })


def _save(path: Path, state: MonitorState):
    with NamedTemporaryFile(dir=path.parent, delete=False) as output:
        temp = Path(output.name)
        try:
            output.write(state.model_dump_json().encode())
            output.flush()
            os.fsync(output.fileno())
            output.close()
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


class AlertMonitor:
    def __init__(self, path: Path):
        self.path = path
        self._writer = Lock()
        self.state = MonitorState(version=1, sampled_at=None, evaluated=0, incidents=[])
        self.failed = False

    def acquire(self):
        import fcntl

        if not self.path.is_absolute():
            raise ValueError("Expected an absolute state path")
        lock = self.path.with_name(self.path.name + ".lock").open("a")
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            try:
                self.state = MonitorState.model_validate_json(self.path.read_bytes())
            except FileNotFoundError:
                _save(self.path, self.state)
            return lock
        except Exception:
            lock.close()
            raise

    def act(self, command: AlertAction, actor_id: str) -> AlertActionRecord:
        # The HTTP handler and sampling task both run this file transaction off the event loop.
        with self._writer:
            if self.failed:
                raise AlertUnavailable
            updated = self.state.apply(command, actor_id, datetime.now(timezone.utc))
            try:
                _save(self.path, updated)
            except OSError:
                self.failed = True
                raise AlertUnavailable from None
            self.state = updated
            return updated.actions[0]

    def sample(self, window: AlertWindow, now: datetime):
        with self._writer:
            # Retain automatic transitions in memory for retry if the disk is unavailable.
            updated = self.state.advance(window, now)
            try:
                _save(self.path, updated)
            except Exception:
                self.failed = True
                self.state = updated
                raise
            self.state = updated
            self.failed = False

    def snapshot(self, now: datetime) -> AlertMonitorSnapshot:
        state = self.state
        if self.failed:
            status = "unavailable"
        elif state.sampled_at is None:
            status = "waiting"
        elif expired(state.sampled_at, now):
            status = "stale"
        else:
            status = "running"
        return AlertMonitorSnapshot(
            status=status, sampled_at=state.sampled_at, evaluated=state.evaluated,
            interval_seconds=INTERVAL, stale_seconds=STALE_AFTER, min_samples=MIN_SAMPLES,
            actions=state.actions,
            incidents=[
                incident.model_copy(update={
                    "stale": incident.recovered_at is None and expired(incident.last_hit_at, now),
                    "silenced_until": (incident.silenced_until if incident.silenced_until
                                       and incident.silenced_until > now else None),
                })
                for incident in state.incidents
            ],
        )

    async def run(self, stop: asyncio.Event):
        started_at = datetime.now(timezone.utc)
        while not stop.is_set():
            try:
                await asyncio.wait_for(stop.wait(), timeout=INTERVAL)
                return
            except TimeoutError:
                pass
            window = alert_collector.rotate()
            now = datetime.now(timezone.utc)
            # A suspended process may still hold observations from before the gap.
            # Discard that window instead of dating its samples at resume time.
            delayed = expired(started_at, now)
            started_at = now
            if delayed or (self.state.sampled_at and now < self.state.sampled_at):
                self.failed = True
                logger.warning("Discarded delayed or out-of-order alert window")
                continue
            try:
                await asyncio.to_thread(self.sample, window, now)
            except Exception:
                # Keep the in-memory transitions for the next save. Never log the path or events.
                self.failed = True
                logger.warning("Periodic alert sample or persistence failed")


@asynccontextmanager
async def periodic_alerts():
    path = os.getenv("BLOG_ALERT_STATE_PATH")
    if not path:
        yield None
        return
    monitor = AlertMonitor(Path(path))
    try:
        lock = await asyncio.to_thread(monitor.acquire)
    except Exception:
        logger.warning("Periodic alert state unavailable; check file, ownership and writer count")
        monitor.failed = True
        yield monitor
        return
    with lock:
        alert_collector.rotate()
        stop = asyncio.Event()
        task = asyncio.create_task(monitor.run(stop))
        try:
            yield monitor
        finally:
            stop.set()
            await task
            alert_collector.rotate(enabled=False)
