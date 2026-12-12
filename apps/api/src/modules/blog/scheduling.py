"""Durable publication of explicitly confirmed draft revisions, shared by all API workers."""
import asyncio
import os
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone

from loguru import logger
from pydantic import ValidationError

from src.controller.blog_manage import BlogConflict
from .media import ArticleImageError
from .drafts import BlogDrafts, DraftInvalid, DraftUnavailable


class BlogWritesPaused(Exception):
    pass


class _PermissionRevoked(Exception):
    pass


@contextmanager
def blog_write_window():
    """Hold a shared deployment lock through commit, including background publications."""
    lock = os.getenv("BLOG_ROLLOUT_LOCK")
    if not lock:
        yield
        return
    import fcntl
    try:
        guard = open(lock, "rb")
    except OSError as error:
        raise BlogWritesPaused from error
    with guard:
        try:
            fcntl.flock(guard, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except OSError as error:
            raise BlogWritesPaused from error
        yield


def _utc_now():
    return datetime.now(timezone.utc)


class ScheduledPublisher:
    _RETRY_SECONDS = (30, 120)

    def __init__(self, manager, users, clock=_utc_now):
        self.manager = manager
        self.users = users
        self.clock = clock

    def _require_admin(self, owner, tx, *, lock=False):
        user = self.users.get_auth_context(owner, uow=tx, lock_roles=lock)
        if not user or user["status"] != 1 or not any(
            str(role.get("code", "")).strip().lower() == "admin" for role in user["roles"]
        ):
            raise _PermissionRevoked

    def run_once(self) -> bool:
        """Return whether one due draft was attempted. No work is claimed during cutover."""
        try:
            with blog_write_window():
                return self._try_due()
        except BlogWritesPaused:
            return False

    def _try_due(self) -> bool:
        now = self.clock().astimezone(timezone.utc)
        item = None
        try:
            with self.manager.db.unit_of_work(isolation_level="READ COMMITTED") as tx:
                item = tx.fetch_one(
                    "SELECT owner_id, draft_id, scheduled_revision, revision, next_attempt_at, schedule_attempts "
                    "FROM blog_drafts WHERE next_attempt_at <= %s ORDER BY next_attempt_at, owner_id, draft_id "
                    "LIMIT 1 FOR UPDATE SKIP LOCKED", (now.replace(tzinfo=None),),
                )
                if not item:
                    return False
                owner = item["owner_id"]
                drafts = BlogDrafts(self.manager, owner)
                draft = drafts.get(item["draft_id"], tx=tx)
                # An older binary can edit/publish without knowing about scheduling.
                if (draft.revision != item["scheduled_revision"] or draft.revision <= draft.published_revision
                        or not draft.scheduled_at or draft.scheduled_at > now):
                    raise BlogConflict
                self._require_admin(owner, tx)
                drafts.publish_locked(tx, draft)
                # Recheck after potentially slow body storage and keep grants stable through commit.
                self._require_admin(owner, tx, lock=True)
                tx.commit()
                return True
        except BlogConflict:
            code = "conflict"
        except DraftUnavailable:
            code = "unavailable"
        except (ArticleImageError, DraftInvalid, ValidationError):
            code = "invalid"
        except _PermissionRevoked:
            code = "permission"
        except Exception:
            if not item:
                raise
            code = "storage"
        self._record_failure(item, code)
        return True

    def _record_failure(self, item, code):
        # The publication transaction has rolled back. Never overwrite a concurrent
        # cancellation, edit, successful retry, or receipt after an ambiguous commit.
        attempts = item["schedule_attempts"]
        retry = code == "storage" and attempts < len(self._RETRY_SECONDS)
        if retry:
            after = self.clock().astimezone(timezone.utc) + timedelta(seconds=self._RETRY_SECONDS[attempts])
            assignments, params = "next_attempt_at = %s", (after.replace(tzinfo=None),)
        else:
            assignments, params = "scheduled_revision = NULL, scheduled_at = NULL, next_attempt_at = NULL", ()
        self.manager.db.execute(
            f"UPDATE blog_drafts SET {assignments}, schedule_attempts = schedule_attempts + 1, "
            "schedule_error = %s, updated_at = NOW() WHERE owner_id = %s AND draft_id = %s "
            "AND revision = %s AND COALESCE(scheduled_revision, -1) = %s AND next_attempt_at = %s "
            "AND schedule_attempts = %s",
            (*params, code, item["owner_id"], item["draft_id"], item["revision"],
             item["scheduled_revision"] or -1, item["next_attempt_at"], attempts),
        )


async def _poll(worker, stop):
    while not stop.is_set():
        delay = 10
        try:
            for _ in range(8):
                if stop.is_set() or not await asyncio.to_thread(worker.run_once):
                    break
            else:
                delay = 1
        except Exception:
            logger.warning("Scheduled blog publication poll unavailable")
        try:
            await asyncio.wait_for(stop.wait(), timeout=delay)
        except TimeoutError:
            pass


@asynccontextmanager
async def publication_scheduler(app):
    app.state.blog_scheduler_enabled = os.getenv("BLOG_SCHEDULER_ENABLED") == "1"
    if not app.state.blog_scheduler_enabled:
        yield
        return
    stop = asyncio.Event()
    worker = ScheduledPublisher(app.blog, app.user)
    task = asyncio.create_task(_poll(worker, stop))
    try:
        yield
    finally:
        app.state.blog_scheduler_enabled = False
        stop.set()
        await task
