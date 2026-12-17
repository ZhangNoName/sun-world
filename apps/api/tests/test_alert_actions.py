"""Exercise administrator alert changes with a real isolated state file."""
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import Event
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.core import alert_monitor
from src.core.alert_monitor import AlertConflict, AlertMonitor, MonitorState
from src.core.csrf import CookieCsrfMiddleware
from src.routers.admin import admin
from src.routers.auth.auth import get_current_user
from src.type.admin_type import AlertAction
from test_alert_monitor import window


class AlertActionTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "state.json"
        self.monitor = AlertMonitor(self.path)
        self.now = datetime.now(timezone.utc)
        self.monitor.sample(window(1, 20), self.now)
        self.user = {"id": 42, "roles": [{"code": "admin"}]}
        app = FastAPI()
        app.add_middleware(CookieCsrfMiddleware, allowed_origins=["https://example.test"])
        app.include_router(admin.router)
        app.dependency_overrides[get_current_user] = lambda: self.user
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        for override in (patch.object(admin.app, "alert_monitor", self.monitor, create=True),
                         patch.object(admin.audit_log, "record")):
            self.audit = override.start()
            self.addCleanup(override.stop)

    def command(self, action="acknowledge", **kwargs):
        incident = self.monitor.state.incidents[0]
        return {"key": incident.key, "expected_version": incident.version, "action": action, **kwargs}

    def put(self, command):
        return self.client.put("/admin/alerts/actions", json=command)

    def test_access_and_strict_input(self):
        command = self.command()
        self.user["roles"] = []
        self.assertEqual(self.put(command).status_code, 403)
        self.user["roles"] = [{"code": "admin"}]
        self.client.cookies.set("access_token", "fixture")
        self.assertEqual(self.put(command).status_code, 403)
        self.client.cookies.clear()
        for extra in ({"minutes": 60}, {"actor_id": 19}, {"action": "silence"},
                      {"action": "silence", "minutes": 0}, {"action": "silence", "minutes": "60"},
                      {"action": "resolve"}, {"expected_version": ""}):
            self.assertEqual(self.put({**command, **extra}).status_code, 422)
        with patch.object(admin.app, "alert_monitor", None):
            self.assertEqual(self.put(command).status_code, 503)
        self.assertEqual(self.monitor.state.actions, [])

    def test_acknowledge_silence_and_cancel_atomic_with_actor_and_history(self):
        original = self.command()
        first = self.put(original)
        self.assertEqual(first.status_code, 200)
        self.assertIn("no-store", first.headers["cache-control"])
        self.assertEqual(first.json()["data"]["actor_id"], "42")
        self.assertEqual(self.put(original).status_code, 409)
        self.assertEqual(self.put(self.command()).status_code, 409)
        self.user["id"] = 17
        mute = self.command("silence", minutes=60)
        self.assertEqual(self.put(mute).status_code, 200)
        self.assertEqual(self.put(mute).status_code, 409)
        self.assertEqual(self.put(self.command("silence", minutes=15)).status_code, 409)
        state = self.monitor.state
        incident = state.incidents[0]
        self.assertEqual(incident.silenced_until, state.actions[0].acted_at + timedelta(hours=1))
        self.assertIsNotNone(incident.acknowledged_at)
        self.assertEqual(self.put(self.command("unsilence")).status_code, 200)
        self.assertEqual(self.put(self.command("unsilence")).status_code, 409)
        data = self.client.get("/admin/alerts").json()["data"]["monitor"]
        self.assertIsNone(data["incidents"][0]["silenced_until"])
        self.assertEqual([a["actor_id"] for a in data["actions"]], ["17", "17", "42"])
        self.assertEqual([a["action"] for a in data["actions"]], ["unsilence", "silence", "acknowledge"])
        self.assertEqual(self.audit.call_count, 3)
        restarted = AlertMonitor(self.path)
        with restarted.acquire():
            self.assertEqual(restarted.state, self.monitor.state)

    def test_escalation_gap_expiration_and_new_incidents_do_not_inherit_silence(self):
        self.assertEqual(self.put(self.command()).status_code, 200)
        self.assertEqual(self.put(self.command("silence", minutes=15)).status_code, 200)
        old = self.command("unsilence")
        def after(seconds):
            return self.now + timedelta(seconds=seconds)
        self.monitor.sample(window(1, 20), after(60))
        current = self.monitor.state
        self.assertEqual(current.incidents[0].version, old["expected_version"])
        self.assertIsNotNone(current.incidents[0].acknowledged_at)
        escalated = current.advance(window(2), after(120)).incidents[0]
        self.assertEqual(escalated.severity, "critical")
        self.assertIsNone(escalated.silenced_until)
        self.assertIsNone(escalated.acknowledged_at)
        self.assertNotEqual(escalated.version, old["expected_version"])
        for seconds in range(120, 901, 60):
            current = current.advance(window(1, 20), after(seconds))
        self.monitor.state = current
        deadline = current.incidents[0].silenced_until
        self.assertIsNotNone(self.monitor.snapshot(deadline - timedelta(microseconds=1)).incidents[0].silenced_until)
        self.assertIsNone(self.monitor.snapshot(deadline).incidents[0].silenced_until)
        with self.assertRaises(AlertConflict):
            current.apply(AlertAction(**old), "42", deadline)
        for changed in (current.advance(window(2), after(960)),
                        current.advance(window(1, 20), after(1080)),
                        current.advance(window(), after(960)).advance(window(1, 20), after(1020))):
            latest = changed.incidents[0]
            self.assertIsNone(latest.acknowledged_at)
            self.assertIsNone(latest.silenced_until)
            self.assertNotEqual(latest.version, old["expected_version"])
            with self.assertRaises(AlertConflict):
                changed.apply(AlertAction(**{**old, "action": "acknowledge"}), "42", changed.sampled_at)

    def test_rejects_recovered_and_stale_incidents_even_with_fresh_heartbeat(self):
        command = AlertAction(**self.command())
        for sample in (window(), window(total=0)):
            now = self.now + timedelta(seconds=180)
            state = self.monitor.state.advance(sample, now)
            with self.assertRaises(AlertConflict):
                state.apply(command, "42", now)

    def test_failed_action_does_not_leak_or_apply_on_next_sample(self):
        before = self.path.read_bytes()
        with patch.object(alert_monitor, "_save", side_effect=OSError("private path")):
            response = self.put(self.command())
            self.assertEqual(response.status_code, 503)
            self.assertNotIn("private", response.text)
        self.assertEqual(self.path.read_bytes(), before)
        self.assertEqual(self.put(self.command()).status_code, 503)
        self.monitor.sample(window(1, 20), self.now + timedelta(seconds=60))
        saved = MonitorState.model_validate_json(self.path.read_bytes())
        self.assertIsNone(saved.incidents[0].acknowledged_at)
        self.assertEqual(saved.actions, [])
        self.audit.assert_not_called()

    def test_concurrent_action_and_sampler_keep_one_success(self):
        started, release = Event(), Event()
        save = alert_monitor._save
        def delayed(path, state):
            started.set()
            self.assertTrue(release.wait(3))
            save(path, state)
        cmd = AlertAction(**self.command())
        with patch.object(alert_monitor, "_save", delayed), ThreadPoolExecutor(3) as pool:
            first = pool.submit(self.monitor.act, cmd, "42")
            self.assertTrue(started.wait(3))
            second = pool.submit(self.monitor.act, cmd, "17")
            sample = pool.submit(self.monitor.sample, window(1, 20), self.now + timedelta(seconds=1))
            self.assertFalse(self.monitor.state.actions)
            release.set()
            first.result(3)
            with self.assertRaises(AlertConflict):
                second.result(3)
            sample.result(3)
        persisted = MonitorState.model_validate_json(self.path.read_bytes())
        self.assertEqual(self.monitor.state, persisted)
        self.assertEqual(len(persisted.actions), 1)
        self.assertIsNotNone(persisted.incidents[0].acknowledged_at)

    def test_legacy_file_and_bounded_history(self):
        legacy = self.monitor.state.model_dump(exclude={"actions": True, "incidents": {"__all__": {
            "version", "acknowledged_at", "silenced_until"}}})
        self.monitor.state = MonitorState.model_validate(legacy)
        for index in range(52):
            command = self.command("unsilence") if index % 2 else self.command("silence", minutes=240)
            self.monitor.act(AlertAction(**command), str(index + 1))
        self.assertEqual(len(self.monitor.state.actions), 50)
        self.assertEqual(self.monitor.state.actions[-1].actor_id, "3")
