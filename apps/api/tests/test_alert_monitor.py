import asyncio
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.core import alert_monitor
from src.core.alert_monitor import AlertMonitor, MonitorState, periodic_alerts
from src.core.alert_window import AlertWindow, alert_collector
from src.core.metrics import record_request_metric
from src.core.rum_metrics import record_rum_event

START = datetime(2026, 12, 16, 2, tzinfo=timezone.utc)


def window(errors=0, total=5, poor=None):
    sample = AlertWindow()
    for i in range(total):
        sample.request(500 if i < errors else 200, 30)
    if poor is not None:
        for i in range(5):
            sample.vital("LCP", "poor" if i < poor else "good")
    return sample


class MonitorTests(unittest.TestCase):
    def setUp(self):
        self.monitor = AlertMonitor(Path("unused"))

    def tick(self, seconds, sample):
        now = START + timedelta(seconds=seconds)
        self.monitor.state = self.monitor.state.advance(sample, now)
        return {i.key: i for i in self.monitor.snapshot(now).incidents}

    def test_sparse_samples_age_independently_and_do_not_resolve(self):
        self.assertEqual(self.monitor.snapshot(START).status, "waiting")
        self.tick(0, window(errors=1, poor=4))
        self.tick(60, window(total=4))
        before = self.monitor.snapshot(START + timedelta(seconds=179))
        self.assertEqual(before.evaluated, 0)
        self.assertTrue(all(not i.stale for i in before.incidents))
        at = self.tick(180, window(total=0, poor=0))
        self.assertTrue(at["request_error_rate"].stale)
        self.assertIsNone(at["request_error_rate"].recovered_at)
        self.assertEqual(at["web_vital_LCP_poor_rate"].recovered_at, START + timedelta(seconds=180))
        self.assertEqual(self.monitor.snapshot(START + timedelta(seconds=360)).status, "stale")
        self.assertEqual(self.monitor.snapshot(START).status, "stale")

    def test_escalation_recovery_and_reopening_leave_one_row_per_key(self):
        key = "request_error_rate"
        self.assertEqual(self.tick(0, window(1, 20))[key].severity, "warning")
        again = self.tick(60, window(2))[key]
        self.assertEqual(again.severity, "critical")
        self.assertEqual(again.opened_at, START)
        self.assertEqual(again.last_hit_at, START + timedelta(seconds=60))
        self.assertEqual(again.samples, 5)
        self.tick(120, window())
        recovered = self.tick(180, window())[key]
        self.assertEqual(recovered.recovered_at, START + timedelta(seconds=120))
        reopened = self.tick(240, window(1))[key]
        self.assertIsNone(reopened.recovered_at)
        self.assertEqual(reopened.opened_at, START + timedelta(seconds=240))
        self.assertEqual(len(self.monitor.state.incidents), 1)

    def test_latency_samples_bounded_and_new_window_is_independent(self):
        sample = window(total=210)
        for _ in range(11):
            sample.request(200, 2500)
        alerts = self.tick(0, sample)
        self.assertEqual(alerts["request_p95_latency_ms"].samples, 200)
        self.assertEqual(alerts["request_p95_latency_ms"].actual, 2500)
        self.assertIsNotNone(self.tick(60, window())["request_p95_latency_ms"].recovered_at)

    def test_live_recording_excludes_admin_and_unknown_vitals_and_strips_identifiers(self):
        alert_collector.rotate()
        self.addCleanup(alert_collector.rotate, enabled=False)
        for _ in range(5):
            for route in ("/admin/alerts", "/private"):
                record_request_metric(method="GET", route=route, status_code=500, duration_ms=10)
            for metric, rating in (("LCP", "poor"), ("CLS", "other"), ("private", "poor")):
                record_rum_event({"name": "web_vital", "sessionId": "private-session",
                                  "properties": {"metric": metric, "rating": rating, "value": 1000}})
        alerts = self.tick(0, alert_collector.rotate())
        self.assertEqual(set(alerts), {"request_error_rate", "web_vital_LCP_poor_rate"})
        self.assertEqual(alerts["request_error_rate"].samples, 5)
        self.assertNotIn("private", self.monitor.state.model_dump_json())
        self.tick(60, alert_collector.rotate())
        self.assertEqual(self.monitor.state.evaluated, 0)


class LifecycleTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.path = Path(root.name) / "monitor.json"
        env = patch.dict(os.environ, BLOG_ALERT_STATE_PATH=str(self.path))
        env.start()
        self.addCleanup(env.stop)

    async def wait_for(self, condition):
        async with asyncio.timeout(3):
            while not condition():
                await asyncio.sleep(0.005)

    async def test_disabled_broken_and_competing_writers(self):
        with patch.dict(os.environ, BLOG_ALERT_STATE_PATH=""):
            async with periodic_alerts() as disabled:
                self.assertIsNone(disabled)
                self.assertFalse(self.path.exists())
        async with periodic_alerts() as first:
            async with periodic_alerts() as second:
                self.assertEqual(second.snapshot(START).status, "unavailable")
                self.assertFalse(first.failed)
        self.path.write_text("invalid")
        async with periodic_alerts() as broken:
            self.assertTrue(broken.failed)
        self.assertEqual(self.path.read_text(), "invalid")

    async def test_suspension_cannot_relabel_old_observations_as_fresh(self):
        with patch.object(alert_monitor, "INTERVAL", 0.03), patch.object(alert_monitor, "datetime") as clock:
            clock.now.side_effect = [START, START + timedelta(seconds=200)]
            async with periodic_alerts() as monitor:
                for _ in range(5):
                    alert_collector.request(500, 15)
                await self.wait_for(lambda: monitor.failed)
                self.assertIsNone(monitor.state.sampled_at)
                self.assertEqual(monitor.state.incidents, [])

    async def test_automatic_sampling_retry_restart_and_shutdown_without_reads(self):
        with patch.object(alert_monitor, "INTERVAL", 0.03):
            async with periodic_alerts() as monitor:
                with patch.object(alert_monitor, "_save", side_effect=OSError("disk")):
                    for _ in range(5):
                        alert_collector.request(500, 15)
                    await self.wait_for(lambda: monitor.failed)
                    self.assertEqual(len(monitor.state.incidents), 1)
                await self.wait_for(lambda: not monitor.failed)
        self.assertIsNone(alert_collector.rotate(enabled=False))
        persisted = MonitorState.model_validate_json(self.path.read_bytes())
        self.assertEqual(persisted.incidents[0].key, "request_error_rate")
        async with periodic_alerts() as restarted:
            self.assertEqual(restarted.state, persisted)
            now = persisted.sampled_at + timedelta(seconds=180)
            self.assertEqual(restarted.snapshot(now).status, "stale")
