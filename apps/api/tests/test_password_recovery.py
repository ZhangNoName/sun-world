import asyncio
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.controller.auth_manager import AuthManager
from src.modules.identity.repository import MySqlIdentityRepository
from src.modules.identity.router import get_identity_service, router
from src.modules.identity.service import IdentityService
from src.modules.identity.verification import VerificationDeliveryRegistry, VerificationService
from test_comments import SqliteDb
from test_identity_verification import MemoryRedis, RecordingDelivery


class RecoveryTests(unittest.TestCase):
    email = "person@example.com"

    def setUp(self):
        self.db = SqliteDb()
        self.addCleanup(self.db.conn.close)
        self.db.conn.executescript("""
            ALTER TABLE users ADD COLUMN password TEXT DEFAULT 'before';
            ALTER TABLE users ADD COLUMN status INTEGER DEFAULT 1;
            CREATE TABLE auth_verified_contacts (id TEXT, user_id INTEGER, kind TEXT, normalized_value TEXT);
            CREATE TABLE auth_security_events (id TEXT, user_id INTEGER, event_type TEXT,
                provider TEXT, outcome TEXT, metadata_json TEXT);
            INSERT INTO auth_verified_contacts VALUES ('contact', 1, 'email', 'person@example.com');
        """)
        self.delivery = RecordingDelivery()
        self.sessions = Mock()
        self.auth = SimpleNamespace(
            hash_password=lambda value: AuthManager.hash_password(None, value),
            invalidate_account_sessions=self.sessions,
        )
        service = IdentityService(
            repository=MySqlIdentityRepository(self.db), auth_manager=self.auth, redis=None, providers=None,
            verification=VerificationService(MemoryRedis(), VerificationDeliveryRegistry({"email": self.delivery}),
                                             "test", code_factory=lambda: "123456"),
            public_api_origin="https://api.example.com", public_web_origin="https://example.com",
        )
        self.service = service
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_identity_service] = lambda: service
        self.client = TestClient(app, raise_server_exceptions=False)

    def request(self, email="PERSON@example.com"):
        response = self.client.post("/auth/reset_password/request", json={"email": email})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertNotIn("123456", response.text)
        return response.json()["data"]["challenge_id"]

    def finish(self, token, code="123456"):
        return self.client.post("/auth/reset_password", json={
            "token": token, "code": code, "new_password": "the replacement password",
        })

    def test_verified_email_changes_only_the_bound_account_once(self):
        token = self.request()
        self.assertEqual(self.delivery.messages, [(self.email, '123456')])
        self.assertEqual(self.finish(token).status_code, 200)
        self.sessions.assert_called_once_with(1)
        row = self.db.fetch_one("SELECT password FROM users WHERE id = 1")
        self.assertTrue(AuthManager.verify_password(None, "the replacement password", row["password"]))
        self.assertEqual(self.finish(token).status_code, 401)
        self.assertEqual(self.db.fetch_all("SELECT user_id,event_type FROM auth_security_events"),
                         [{"user_id": 1, "event_type": "password_reset"}])

    def test_no_account_creation_or_change_for_unverified_or_inactive_addresses(self):
        token = self.request("unbound@example.com")
        self.assertFalse(self.delivery.messages)
        self.assertEqual(self.finish(token).status_code, 401)
        self.assertEqual(self.db.fetch_all("SELECT id FROM users"), [{"id": 1}])
        self.sessions.assert_not_called()

    def test_inactive_email_does_not_get_a_code(self):
        self.db.execute("UPDATE users SET status=0")
        self.db.commit()
        token = self.request()
        self.assertFalse(self.delivery.messages)
        self.assertEqual(self.finish(token).status_code, 401)

    def test_changed_contact_and_password_invalidate_pending_requests(self):
        for update in ("UPDATE auth_verified_contacts SET id='other'", "UPDATE users SET password='changed'"):
            with self.subTest(update=update):
                self.service.verification.redis = MemoryRedis()
                token = self.request()
                self.db.execute(update)
                self.db.commit()
                self.assertEqual(self.finish(token).status_code, 401)
                self.sessions.assert_not_called()

    def test_single_use_and_different_verification_purposes(self):
        challenge = asyncio.run(self.service.request_verification(
            channel="email", target=self.email, client_key="local",
        ))
        self.assertEqual(self.finish(challenge.challenge_id).status_code, 401)
        self.service.verification.redis = MemoryRedis()
        token = self.request()
        with self.assertRaisesRegex(Exception, "验证码无效"):
            self.service.complete_verification(token, "123456")
        self.service.verification.redis = MemoryRedis()
        token = self.request()
        self.assertEqual(self.finish(token, "000000").status_code, 401)
        self.assertEqual(self.finish(token).status_code, 401)
        self.sessions.assert_not_called()

    def test_rollback_on_session_store_outage(self):
        self.sessions.side_effect = OSError("unavailable")
        result = self.finish(self.request())
        self.assertEqual(result.status_code, 503)
        self.assertEqual(result.json()["detail"]["code"], "AUTH_RECOVERY_UNAVAILABLE")
        self.assertEqual(self.db.fetch_one("SELECT password FROM users")["password"], "before")
        self.assertFalse(self.db.fetch_all("SELECT id FROM auth_security_events"))
