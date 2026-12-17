"""Exercise admin-only overview data with the same body visibility rule as article details."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from integration.fixture_blog import Bodies
from test_comments import SqliteDb
from src.core.admin_alerts import build_admin_alerts_snapshot
from src.routers.admin import admin
from src.routers.auth.auth import get_current_user


class AdminContentTests(unittest.TestCase):
    def setUp(self):
        self.db = SqliteDb()
        self.addCleanup(self.db.conn.close)
        self.bodies = Bodies()
        self.user = {'id': 1, 'roles': [{'code': 'admin'}]}
        self.app = FastAPI()
        self.app.include_router(admin.router)
        self.app.dependency_overrides[get_current_user] = lambda: self.user
        for name, store in [('mysql', self.db), ('mongo', self.bodies)]:
            patcher = patch.object(admin.app, name, store, create=True)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.client = TestClient(self.app)
        self.url = '/admin/publications/recent'

    def test_permissions_unavailable_and_bad_cursors(self):
        self.user['roles'] = []
        self.assertEqual(self.client.get(self.url).status_code, 403)
        self.user['roles'] = [{'code': 'admin'}]
        for cursor in ('', '20260230000000.1', '20260415000000.0', '20260415000000.2147483648', 'bad'):
            self.assertEqual(self.client.get(self.url, params={'cursor': cursor}).status_code, 400)
        with patch.object(self.db, 'fetch_all', side_effect=RuntimeError('private metadata')):
            result = self.client.get(self.url)
            self.assertEqual(result.status_code, 503)
            self.assertNotIn('private', result.text)
        with patch.object(self.bodies, 'find', side_effect=RuntimeError('private body')):
            self.assertEqual(self.client.get(self.url).status_code, 503)

    def test_first_publish_time_ties_legacy_archives_and_missing_bodies(self):
        self.db.execute("UPDATE blog SET created_at='2026-01-01 00:00:00', updated_at='2027-01-01 00:00:00'")
        self.bodies.versions['valid'] = {'content': 'private body'}
        for i in range(2, 14):
            self.db.execute("INSERT INTO blog(id,title,created_at,body_revision) VALUES(%s,%s,%s,%s)",
                            (i, str(i), '2026-01-02 12:00:00', 'missing' if i == 11 else 'valid'))
        self.db.execute("UPDATE blog SET is_deleted=1 WHERE id IN (12,13)")
        self.db.execute("UPDATE blog SET archived_at=CURRENT_TIMESTAMP WHERE id=13")
        self.db.commit()
        with patch.object(self.bodies, 'find_one', side_effect=AssertionError('do not fetch full bodies')):
            first = self.client.get(self.url)
            self.assertIn('no-store', first.headers['cache-control'])
            data = first.json()['data']
            self.assertEqual([r['id'] for r in data['items']], [10, 9, 8, 7, 6])
            self.assertEqual(set(data['items'][0]), {'id', 'title', 'author', 'created_at'})
            self.db.execute("INSERT INTO blog(id,title,body_revision) VALUES(14,'new','valid')")
            self.db.commit()
            second = self.client.get(self.url, params={'cursor': data['next_cursor']}).json()['data']
            self.assertEqual([r['id'] for r in second['items']], [5, 4, 3, 2, 1])
            self.assertIsNone(second['next_cursor'])

    def test_scan_limit_keeps_a_way_to_continue_through_missing_bodies(self):
        self.db.execute("UPDATE blog SET created_at='2020-01-01 00:00:00'")
        for _ in range(100):
            self.db.execute("INSERT INTO blog(title, body_revision) VALUES('missing','absent')")
        self.db.commit()
        with patch.object(self.bodies, 'find', wraps=self.bodies.find) as reads:
            data = self.client.get(self.url).json()['data']
            self.assertEqual(data['items'], [])
            self.assertEqual(reads.call_count, 5)
        self.assertIsNotNone(data['next_cursor'])
        last = self.client.get(self.url, params={'cursor': data['next_cursor']}).json()['data']
        self.assertEqual([r['id'] for r in last['items']], [1])
        self.assertIsNone(last['next_cursor'])

    def test_alert_monitor_is_admin_only_and_reads_do_not_advance_sampling(self):
        from src.core.alert_monitor import AlertMonitor
        monitor = AlertMonitor(Path("unused"))
        with patch.object(admin.app, "alert_monitor", monitor, create=True):
            self.user["roles"] = []
            self.assertEqual(self.client.get("/admin/alerts").status_code, 403)
            self.user["roles"] = [{"code": "admin"}]
            for _ in range(2):
                response = self.client.get("/admin/alerts")
                self.assertIn("no-store", response.headers["cache-control"])
                self.assertEqual(response.json()["data"]["monitor"]["status"], "waiting")
                self.assertIsNone(monitor.state.sampled_at)
        self.assertIsNone(self.client.get("/admin/alerts").json()["data"].get("monitor"))

    def test_process_thresholds_report_observations_even_with_no_alerts(self):
        empty = build_admin_alerts_snapshot(request_snapshot=None, rum_snapshot=None)
        self.assertEqual((empty['request_samples'], empty['vital_samples']), (0, 0))
        result = build_admin_alerts_snapshot(
            request_snapshot={'total_requests': 500, 'error_requests': 0},
            rum_snapshot={'web_vitals': {'CLS': {'count': 3}, 'LCP': {'count': 7}}},
        )
        self.assertEqual((result['request_samples'], result['vital_samples'], result['alert_count']), (500, 10, 0))

    def test_cursor_keeps_fractional_seconds_from_existing_tables(self):
        self.bodies.versions['valid'] = {'content': 'body'}
        self.db.execute("UPDATE blog SET is_deleted=1")
        for i in range(2, 8):
            self.db.execute("INSERT INTO blog(id,title,created_at,body_revision) VALUES(%s,'t',%s,'valid')",
                            (i, f'2026-01-02 12:00:00.{i - 1}00000'))
        self.db.commit()
        first = self.client.get(self.url).json()['data']
        second = self.client.get(self.url, params={'cursor': first['next_cursor']}).json()['data']
        self.assertEqual([r['id'] for r in second['items']], [2])
