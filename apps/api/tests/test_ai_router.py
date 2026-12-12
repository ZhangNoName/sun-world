import asyncio
import json
import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from os import environ
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from starlette.requests import Request
from fastapi.testclient import TestClient


API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))


class FakeService:
    def __init__(self):
        self.seen_user_id = "unset"
        self.seen_guest_session_id = None
        self.seen_request = None
        self.guest_provider_factory = object()

    async def list_providers(self, *, guest=False):
        from src.modules.ai.schemas import AiProviderDescriptor

        model = ("openai-guest", "OpenAI") if guest else ("deepseek", "DeepSeek")
        return [AiProviderDescriptor(id=model[0], name=model[1])]

    def validate_run_request(self, user_id, request):
        from src.modules.ai.service import AiService

        return AiService.validate_run_request(self, user_id, request)

    async def resolve_run_conversation_id(self, _user_id, request):
        self.event_loop_thread_id = threading.get_ident()
        return request.conversation_id

    async def history_revision(self, _user_id, _conversation_id):
        return 0

    async def stream_run(self, user_id, request, *, guest_session_id=None, new_conversation_id=None, expected_revision=None):
        from src.modules.ai.schemas import AiStreamEvent

        self.seen_user_id = user_id
        self.seen_guest_session_id = guest_session_id
        self.seen_request = request
        yield AiStreamEvent(
            event_id="evt-1",
            type="run.started",
            conversation_id="guest-1",
            message_id="msg-1",
            sequence=0,
            data={},
        )
        yield AiStreamEvent(
            event_id="evt-2",
            type="message.completed",
            conversation_id="guest-1",
            message_id="msg-1",
            sequence=1,
            data={"blocks": [{"type": "text", "text": "ok", "format": "markdown"}]},
        )


class FakeAuthenticatedService(FakeService):
    async def save_provider_profile(self, user_id, profile):
        from src.modules.ai.schemas import AiProviderProfile

        self.seen_user_id = user_id
        return AiProviderProfile(
            id="profile-1",
            provider=profile.provider,
            name=profile.name,
            base_url=profile.base_url,
            model=profile.model,
            is_default=profile.is_default,
            has_api_key=False,
        )


class FakeAuth:
    def get_user_from_token(self, _token, check_redis=False):
        return {"id": "2"}


class BrokenAuth:
    def get_user_from_token(self, _token, check_redis=False):
        raise TimeoutError("redis unavailable")


class AiRouterTests(unittest.TestCase):
    def test_metaphysics_availability_exposes_worker_result_without_a_model(self):
        from src.modules.ai.metaphysics import MetaphysicsAvailability

        self.service.metaphysics_availability = MetaphysicsAvailability()
        with patch.dict(environ, SUN_WORLD_METAPHYSICS_CLI_PATH="/missing/metaphysics"):
            response = self.client.get("/ai/v1/metaphysics/availability")
        self.assertEqual(response.status_code, 200)
        self.assertIs(response.json()["data"], False)
        self.assertEqual(response.headers["Cache-Control"], "no-store")

    def setUp(self):
        from src.modules.ai.router import (
            get_ai_service,
            get_optional_ai_user_id,
            router,
        )

        self.service = FakeService()
        class LeaseRedis:
            def __init__(inner_self):
                inner_self.acquired = 0
                inner_self.released = 0
                inner_self.rate_consumed = 0
                inner_self.acquire_calls = []
                inner_self.release_calls = []
                inner_self.thread_ids = []

            def consume_multi_fixed_window(inner_self, _limits):
                inner_self.thread_ids.append(threading.get_ident())
                inner_self.rate_consumed += 1
                return True, 600

            def get(inner_self, name):
                inner_self.thread_ids.append(threading.get_ident())
                return 1 if name.startswith("ai:run_rate:") else None

            def acquire_bounded_lease(inner_self, **kwargs):
                inner_self.thread_ids.append(threading.get_ident())
                inner_self.acquired += 1
                inner_self.acquire_calls.append(kwargs)
                return True

            def release_bounded_lease(inner_self, **kwargs):
                inner_self.thread_ids.append(threading.get_ident())
                inner_self.released += 1
                inner_self.release_calls.append(kwargs)
                return 1

        self.lease_redis = LeaseRedis()
        self.redis_patch = patch.object(
            __import__("src.modules.ai.router", fromlist=["app"]).app,
            "redis",
            self.lease_redis,
            create=True,
        )
        self.redis_patch.start()
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_ai_service] = lambda: self.service
        app.dependency_overrides[get_optional_ai_user_id] = lambda: None
        self.client = TestClient(app)

    def tearDown(self):
        self.redis_patch.stop()

    def test_lists_single_guest_model_and_separate_account_catalog(self):
        from src.modules.ai.router import get_optional_ai_user_id

        response = self.client.get("/ai/v1/providers")

        self.assertEqual(response.status_code, 200)
        self.assertEqual([row["id"] for row in response.json()["data"]], ["openai-guest"])
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertIn("Cookie", response.headers["Vary"])
        self.client.app.dependency_overrides[get_optional_ai_user_id] = lambda: 7
        response = self.client.get("/ai/v1/providers")
        self.assertEqual([row["id"] for row in response.json()["data"]], ["deepseek"])

    def test_saved_receipts_bypass_generation_quota_and_leases(self):
        import asyncio
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.router import get_ai_service, get_optional_ai_user_id
        from test_ai_service import FakeRegistry, configured_service

        service = asyncio.run(configured_service(InMemoryAiRepository(), FakeRegistry()))
        self.client.app.dependency_overrides[get_ai_service] = lambda: service
        self.client.app.dependency_overrides[get_optional_ai_user_id] = lambda: 7
        path = "/ai/v1/runs/stream"
        def send(body):
            response = self.client.post(path, json=body)
            self.assertEqual(response.status_code, 200)
            return [json.loads(line.removeprefix("data: ")) for line in response.text.splitlines() if line]

        turn = {"message": "first", "client_turn_id": "msg_" + "a" * 32}
        started = send(turn)[0]
        edit = {"message": "edit", "conversation_id": started["conversation_id"],
                "parent_message_id": started["data"]["user_message_id"], "client_reply_id": "msg_" + "b" * 32,
                "expected_history_revision": 2}
        self.assertEqual(send(edit)[-1]["type"], "message.completed")
        with patch.object(self.lease_redis, "consume_multi_fixed_window", side_effect=AssertionError("charged replay")), \
                patch.object(self.lease_redis, "acquire_bounded_lease", side_effect=AssertionError("leased replay")):
            self.assertTrue(send(edit)[-1]["data"]["replayed"])
            self.assertEqual(send(turn)[-1]["data"]["code"], "AI_CONVERSATION_CHANGED")
            self.client.app.dependency_overrides[get_optional_ai_user_id] = lambda: 8
            self.assertEqual(send(edit)[-1]["data"]["code"], "AI_RESOURCE_NOT_FOUND")

    def test_guest_disallowed_fields_and_disabled_provider_do_not_consume_quota(self):
        for body, status, code in (
            ({"model_id": "deepseek"}, 403, "AI_GUEST_MODEL_NOT_ALLOWED"),
            ({"provider_profile_id": "my-model"}, 401, "AI_AUTH_REQUIRED"),
            ({"parent_message_id": "my-message"}, 401, "AI_AUTH_REQUIRED"),
        ):
            with self.subTest(body=body):
                response = self.client.post("/ai/v1/runs/stream", json={"message": "hello", **body})
                self.assertEqual(response.status_code, status)
                self.assertEqual(response.json()["detail"]["code"], code)

        invalid_effort = self.client.post(
            "/ai/v1/runs/stream", json={"message": "hello", "reasoning_effort": "max"}
        )
        self.assertEqual(invalid_effort.status_code, 422)
        self.service.guest_provider_factory = None
        response = self.client.post("/ai/v1/runs/stream", json={"message": "hello"})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"]["code"], "AI_GUEST_PROVIDER_UNAVAILABLE")
        self.assertEqual(self.lease_redis.rate_consumed, 0)
        self.assertEqual(self.lease_redis.acquired, 0)
        self.assertIsNone(self.service.seen_request)

    def test_supplied_conversation_id_must_fit_an_sse_event_before_taking_a_lease(self):
        for invalid in ("", "a" * 161):
            response = self.client.post("/ai/v1/runs/stream", json={"conversation_id": invalid, "message": "hello"})
            self.assertEqual(response.status_code, 422)
        self.assertEqual(self.lease_redis.acquired, 0)

    def test_guest_stream_does_not_forge_a_persistent_user_id(self):
        response = self.client.post("/ai/v1/runs/stream", json={"message": "hello"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.service.seen_user_id, None)
        self.assertIn('"version":"1"', response.text)
        self.assertEqual(response.text.count("data:"), 2)
        self.assertEqual(response.headers["x-ratelimit-remaining"], "19")
        self.assertRegex(self.service.seen_guest_session_id, r"^[A-Za-z0-9_-]{32,128}$")
        self.assertIn("ai_guest_session=", response.headers["set-cookie"])
        self.assertIn("HttpOnly", response.headers["set-cookie"])
        self.assertEqual(self.lease_redis.acquired, 2)
        self.assertEqual(self.lease_redis.released, 2)
        self.assertEqual(self.lease_redis.rate_consumed, 1)
        self.assertTrue(self.lease_redis.thread_ids)
        self.assertTrue(
            all(
                thread_id != self.service.event_loop_thread_id
                for thread_id in self.lease_redis.thread_ids
            )
        )

    def test_invalid_body_never_acquires_a_concurrency_lease(self):
        response = self.client.post("/ai/v1/runs/stream", json={})

        self.assertEqual(response.status_code, 422)
        self.assertEqual(self.lease_redis.rate_consumed, 0)
        self.assertEqual(self.lease_redis.acquired, 0)
        self.assertEqual(self.lease_redis.released, 0)

    def test_global_concurrency_lease_ttl_cannot_expire_before_provider_deadline(self):
        from fastapi import HTTPException
        from src.modules.ai import router as ai_router

        with patch.dict(
            environ,
            {"AI_RUN_CONCURRENCY_TTL_SECONDS": "179"},
        ):
            with self.assertRaises(HTTPException) as caught:
                ai_router.acquire_ai_run_lease()

        self.assertEqual(caught.exception.status_code, 503)
        self.assertEqual(
            caught.exception.detail["code"],
            "AI_RATE_LIMIT_CONFIGURATION_INVALID",
        )
        self.assertEqual(self.lease_redis.acquired, 0)

    def test_existing_conversation_uses_a_hashed_distributed_run_lease(self):
        response = self.client.post(
            "/ai/v1/runs/stream",
            json={"conversation_id": "private-conversation", "message": "hello"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.lease_redis.acquired, 2)
        conversation_call = self.lease_redis.acquire_calls[1]
        self.assertTrue(conversation_call["name"].startswith("ai:conversation_run:"))
        self.assertNotIn("private-conversation", conversation_call["name"])
        self.assertEqual(conversation_call["limit"], 1)
        self.assertGreaterEqual(conversation_call["ttl"], 240)
        self.assertEqual(self.lease_redis.released, 2)
        self.assertEqual(
            self.lease_redis.release_calls[0]["name"],
            conversation_call["name"],
        )
        self.assertTrue(
            all(
                thread_id != self.service.event_loop_thread_id
                for thread_id in self.lease_redis.thread_ids
            )
        )

    def test_overlapping_conversation_run_returns_standard_failed_event(self):
        original_acquire = self.lease_redis.acquire_bounded_lease

        def reject_conversation(**kwargs):
            if kwargs["name"].startswith("ai:conversation_run:"):
                self.lease_redis.acquired += 1
                self.lease_redis.acquire_calls.append(kwargs)
                return False
            return original_acquire(**kwargs)

        self.lease_redis.acquire_bounded_lease = reject_conversation
        response = self.client.post(
            "/ai/v1/runs/stream",
            json={"conversation_id": "conv-busy", "message": "hello"},
        )

        self.assertEqual(response.status_code, 200)
        self.assertIn('"type":"run.failed"', response.text)
        self.assertIn('"code":"AI_CONVERSATION_BUSY"', response.text)
        self.assertEqual(self.service.seen_user_id, "unset")
        self.assertEqual(self.lease_redis.released, 1)
        self.assertEqual(self.lease_redis.release_calls[0]["name"], "ai:run_concurrency")

    def test_authenticated_stream_returns_the_parent_for_immediate_edit_and_regeneration(self):
        from src.modules.ai import router as ai_router
        from src.modules.ai.repositories import InMemoryAiRepository
        from test_ai_service import FakeRegistry, configured_service

        self.service = asyncio.run(configured_service(InMemoryAiRepository(), FakeRegistry()))
        self.client.app.dependency_overrides.pop(ai_router.get_optional_ai_user_id)
        self.client.cookies.set("access_token", "test-token")

        def stream(**fields):
            response = self.client.post("/ai/v1/runs/stream", json=fields)
            self.assertEqual(response.status_code, 200)
            events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
            self.assertEqual((events[0]["type"], events[-1]["type"]), ("run.started", "message.completed"))
            return events[0]

        with patch.object(ai_router.app, "auth", FakeAuth(), create=True):
            first = stream(message="first")
            conversation_id = first["conversation_id"]
            parent_id = first["data"]["user_message_id"]
            identity = dict(conversation_id=conversation_id, parent_message_id=parent_id)
            self.assertEqual(stream(message="first", **identity)["data"]["user_message_id"], parent_id)
            response = self.client.patch(f"/ai/v1/messages/{parent_id}", json={"content": "edited"})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["data"]["id"], parent_id)
            self.assertEqual(stream(message="edited", **identity)["data"]["user_message_id"], parent_id)
            history = self.client.get(f"/ai/v1/conversations/{conversation_id}").json()["data"]["messages"]
            self.assertEqual([message["role"] for message in history], ["user", "assistant"])
            self.assertEqual(history[0]["blocks"][0]["text"], "edited")

    def test_first_authenticated_run_holds_the_lock_on_its_published_conversation_id(self):
        self._check_first_run_lock(user_id=7)

    def test_first_guest_run_with_no_id_holds_the_lock_for_subsequent_requests(self):
        self._check_first_run_lock(user_id=None)

    def _check_first_run_lock(self, user_id):
        from src.modules.ai.router import get_optional_ai_user_id
        from src.modules.ai.repositories import InMemoryAiRepository
        from test_ai_service import FakeRegistry, configured_service

        generation, finish = threading.Event(), threading.Event()
        class PausingProvider:
            async def stream(self, messages):
                self.messages = messages
                generation.set()
                if not await asyncio.to_thread(finish.wait, 5):
                    raise RuntimeError("test provider timed out")
                yield "answer"

        held = set()
        def acquire(*, name, **_kwargs):
            if name == "ai:run_concurrency":
                return True
            if name in held:
                return False
            held.add(name)
            return True

        def release(*, name, **_kwargs):
            held.discard(name)

        registry = FakeRegistry()
        registry.provider = PausingProvider()
        self.service = asyncio.run(configured_service(InMemoryAiRepository(), registry))
        started = []
        actual_stream = self.service.stream_run
        async def observe_first_event(*args, **kwargs):
            async for event in actual_stream(*args, **kwargs):
                if event.type == "run.started":
                    started.append(event)
                yield event
        self.service.stream_run = observe_first_event
        self.client.app.dependency_overrides[get_optional_ai_user_id] = lambda: user_id
        with patch.object(self.lease_redis, "acquire_bounded_lease", acquire), \
             patch.object(self.lease_redis, "release_bounded_lease", release), \
             ThreadPoolExecutor(max_workers=1) as pool, TestClient(self.client.app) as other:
            if user_id is None:
                for client in (self.client, other):
                    client.cookies.set("ai_guest_session", "g" * 32)
            first = pool.submit(self.client.post, "/ai/v1/runs/stream", json={"message": "first"})
            try:
                self.assertTrue(generation.wait(5))
                conversation_id = started[0].conversation_id
                parent_id = started[0].data["user_message_id"]
                if user_id is not None:
                    edit = other.patch(f"/ai/v1/messages/{parent_id}", json={"content": "racing edit"})
                    self.assertEqual(edit.status_code, 409)
                    self.assertEqual(edit.json()["detail"]["code"], "AI_CONVERSATION_BUSY")
                second = other.post("/ai/v1/runs/stream", json={"message": "second", "conversation_id": conversation_id})
                self.assertIn("AI_CONVERSATION_BUSY", second.text)
            finally:
                finish.set()
            self.assertIn("message.completed", first.result(5).text)
            if user_id is not None:
                history = other.get(f"/ai/v1/conversations/{conversation_id}").json()["data"]["messages"]
                self.assertEqual([message["blocks"][0]["text"] for message in history], ["first", "answer"])
            retry = other.post("/ai/v1/runs/stream", json={"message": "retry", "conversation_id": conversation_id})
            self.assertIn("message.completed", retry.text)
            self.assertEqual([message["content"] for message in registry.provider.messages[-3:]], ["first", "answer", "retry"])
            self.assertFalse(held)

    def test_parent_regeneration_lease_uses_server_resolved_conversation(self):
        from src.modules.ai import router as ai_router

        class ResolvingService(FakeService):
            async def resolve_run_conversation_id(self, _user_id, _request):
                return "server-owned-conversation"

        self.service = ResolvingService()
        self.client.app.dependency_overrides[ai_router.get_ai_service] = (
            lambda: self.service
        )
        self.client.app.dependency_overrides[ai_router.get_optional_ai_user_id] = (
            lambda: 7
        )

        response = self.client.post(
            "/ai/v1/runs/stream",
            json={
                "conversation_id": "client-tampered-conversation",
                "parent_message_id": "parent-one",
                "message": "retry",
            },
        )

        self.assertEqual(response.status_code, 200)
        conversation_call = self.lease_redis.acquire_calls[1]
        expected_name = ai_router.ai_conversation_lease_name(
            "server-owned-conversation",
            7,
            None,
        )
        self.assertEqual(conversation_call["name"], expected_name)
        self.assertEqual(
            self.service.seen_request.conversation_id,
            "server-owned-conversation",
        )
        self.assertNotIn("client-tampered-conversation", conversation_call["name"])

    def test_parent_conversation_mismatch_returns_failed_before_lock_or_stream(self):
        from src.modules.ai import router as ai_router
        from src.modules.ai.errors import AiDomainError

        class RejectingService(FakeService):
            async def resolve_run_conversation_id(self, _user_id, _request):
                raise AiDomainError(
                    "AI_CONVERSATION_MISMATCH",
                    "Parent mismatch.",
                    status_code=409,
                )

        self.service = RejectingService()
        self.client.app.dependency_overrides[ai_router.get_ai_service] = (
            lambda: self.service
        )
        self.client.app.dependency_overrides[ai_router.get_optional_ai_user_id] = (
            lambda: 7
        )

        response = self.client.post(
            "/ai/v1/runs/stream",
            json={
                "conversation_id": "fake",
                "parent_message_id": "parent",
                "message": "retry",
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertIn('"code":"AI_CONVERSATION_MISMATCH"', response.text)
        self.assertEqual(self.service.seen_user_id, "unset")
        self.assertEqual(self.lease_redis.acquired, 1)
        self.assertEqual(self.lease_redis.released, 1)

    def test_rate_limit_uses_hashed_guest_principal_and_fails_closed(self):
        from fastapi import HTTPException
        from src.modules.ai import router as ai_router

        class RateRedis:
            def __init__(self, result, counts=None):
                self.result = result
                self.calls = []
                self.counts = counts or {}

            def consume_multi_fixed_window(self, limits):
                self.calls.append(limits)
                return self.result

            def get(self, name):
                return self.counts.get(name, 0)

        request = Request(
            {
                "type": "http",
                "method": "POST",
                "path": "/ai/v1/runs/stream",
                "headers": [],
                "client": ("203.0.113.10", 1234),
            }
        )
        redis = RateRedis((True, 55))
        with patch.object(ai_router.app, "redis", redis, create=True):
            decision = ai_router.enforce_ai_run_rate_limit(request, user_id=None)

        self.assertEqual(decision.remaining, 20)
        self.assertNotIn("203.0.113.10", str(redis.calls[0]))
        self.assertEqual(len(redis.calls[0]), 5)
        self.assertIn(("ai:run_daily:guest_global", 500, 86_400), redis.calls[0])
        self.assertIn(("ai:run_daily:global", 2_000, 86_400), redis.calls[0])

        principal_key = redis.calls[0][0][0]
        blocked = RateRedis((False, 44), {principal_key: 20})
        with patch.object(ai_router.app, "redis", blocked, create=True):
            with self.assertRaises(HTTPException) as caught:
                ai_router.enforce_ai_run_rate_limit(request, user_id=None)
        self.assertEqual(caught.exception.status_code, 429)
        self.assertEqual(caught.exception.detail["code"], "AI_RATE_LIMITED")
        self.assertEqual(caught.exception.headers["Retry-After"], "44")

        global_blocked = RateRedis(
            (False, 33),
            {principal_key: 1, "ai:run_rate:global": 200},
        )
        with patch.object(ai_router.app, "redis", global_blocked, create=True):
            with self.assertRaises(HTTPException) as caught:
                ai_router.enforce_ai_run_rate_limit(request, user_id=None)
        self.assertEqual(caught.exception.status_code, 503)
        self.assertEqual(
            caught.exception.detail["code"],
            "AI_GLOBAL_BUDGET_EXHAUSTED",
        )

        daily_blocked = RateRedis(
            (False, 32_000),
            {
                principal_key: 1,
                "ai:run_rate:global": 1,
                "ai:run_daily:guest_global": 500,
            },
        )
        with patch.object(ai_router.app, "redis", daily_blocked, create=True):
            with self.assertRaises(HTTPException) as caught:
                ai_router.enforce_ai_run_rate_limit(request, user_id=None)
        self.assertEqual(caught.exception.status_code, 503)
        self.assertEqual(
            caught.exception.detail["code"],
            "AI_DAILY_BUDGET_EXHAUSTED",
        )
        self.assertEqual(caught.exception.headers["Retry-After"], "32000")

    def test_optional_auth_downgrades_redis_failures_to_guest_access(self):
        from src.modules.ai import router as ai_router

        request = Request(
            {
                "type": "http",
                "method": "POST",
                "path": "/ai/v1/runs/stream",
                "headers": [(b"cookie", b"access_token=stale-token")],
            }
        )
        with patch.object(ai_router.app, "auth", BrokenAuth(), create=True):
            self.assertIsNone(ai_router.get_optional_ai_user_id(request))

    def test_saves_provider_profile_for_a_dict_backed_authenticated_user(self):
        from src.modules.ai import router as ai_router

        self.service = FakeAuthenticatedService()
        self.client.app.dependency_overrides[ai_router.get_ai_service] = (
            lambda: self.service
        )
        self.client.app.dependency_overrides.pop(ai_router.get_optional_ai_user_id)

        with patch.object(ai_router.app, "auth", FakeAuth(), create=True):
            response = self.client.post(
                "/ai/v1/provider-profiles",
                headers={"Cookie": "access_token=test-token"},
                json={
                    "provider": "deepseek",
                    "name": "DeepSeek",
                    "base_url": "https://api.deepseek.com",
                    "model": "deepseek-chat",
                    "is_default": True,
                },
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.service.seen_user_id, 2)
        self.assertEqual(response.json()["data"]["id"], "profile-1")


class AiRouterCleanupTests(unittest.IsolatedAsyncioTestCase):
    async def test_expired_holder_cannot_adopt_new_revision_between_lease_and_service(self):
        from fastapi import HTTPException
        from types import SimpleNamespace
        from unittest.mock import Mock
        from src.modules.ai import router
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiMessageEditRequest, AiRunRequest, AiTextBlock
        from test_ai_service import FakeRegistry, configured_service

        scope = {"type": "http", "headers": []}
        repo = InMemoryAiRepository()
        service = await configured_service(repo, FakeRegistry())
        for kind in ("edit", "ordinary", "patch"):
            chat = await repo.create_conversation(7, "chat")
            parent = await repo.append_message(7, chat.id, "user", [AiTextBlock(text="old question")])
            grabbed, resume = threading.Event(), threading.Event()
            redis = Mock()
            def take(*, name, **_kwargs):
                if not grabbed.is_set():
                    # The first acquisition succeeded at Redis, but the holder
                    # has not yet returned from acquire to call the service.
                    grabbed.set()
                    if not resume.wait(5):
                        raise TimeoutError()
                # The simulated clock has passed the old holder's lease deadline.
                return True
            redis.acquire_bounded_lease.side_effect = take
            async def stream(body):
                response = await router.stream_run(body, Request(scope), 7, service)
                return [json.loads(frame.removeprefix("data: ")) async for frame in response.body_iterator]
            body = AiRunRequest(conversation_id=chat.id, message="superseded",
                                parent_message_id=parent.id if kind == "edit" else None)
            with patch.object(router.app, "redis", redis, create=True), \
                 patch.object(router, "enforce_ai_run_rate_limit", return_value=SimpleNamespace(limit=10, remaining=9)), \
                 patch.object(router, "acquire_ai_run_lease", return_value=(redis, "global")):
                first = asyncio.create_task(
                    router.edit_message(parent.id, AiMessageEditRequest(content="superseded"), 7, service)
                    if kind == "patch" else stream(body)
                )
                try:
                    self.assertTrue(await asyncio.to_thread(grabbed.wait, 3))
                    new = await stream(AiRunRequest(conversation_id=chat.id, message="new question", parent_message_id=parent.id))
                    self.assertEqual(new[-1]["type"], "message.completed")
                    snapshot = (await repo.get_conversation(7, chat.id)).model_dump()
                finally:
                    resume.set()
                if kind == "patch":
                    with self.assertRaises(HTTPException) as failed:
                        await first
                    self.assertEqual(failed.exception.status_code, 409)
                    self.assertEqual(failed.exception.detail["code"], "AI_CONVERSATION_CHANGED")
                else:
                    failure = (await first)[-1]
                    self.assertEqual(failure["data"]["code"], "AI_CONVERSATION_CHANGED")
                self.assertEqual((await repo.get_conversation(7, chat.id)).model_dump(), snapshot)

    async def test_disconnect_drains_inflight_answer_before_edit_can_obtain_lease(self):
        from fastapi import HTTPException
        from types import SimpleNamespace
        from unittest.mock import Mock
        from src.modules.ai import router
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiMessageEditRequest, AiRunRequest
        from test_ai_service import FakeRegistry, configured_service

        started, finish = threading.Event(), threading.Event()
        class DelayedWrites(InMemoryAiRepository):
            async def append_message(self, user, conversation, role, blocks, status="completed", **kwargs):
                if role == "assistant":
                    writer = super().append_message
                    def persist():
                        started.set()
                        if not finish.wait(5):
                            raise TimeoutError()
                        return asyncio.run(writer(user, conversation, role, blocks, status, **kwargs))
                    return await asyncio.to_thread(persist)
                return await super().append_message(user, conversation, role, blocks, status, **kwargs)

        repo = DelayedWrites()
        service = await configured_service(repo, FakeRegistry())
        redis = Mock()
        held = set()
        def acquire(*, name, **_kwargs):
            if name in held:
                return False
            held.add(name)
            return True
        redis.acquire_bounded_lease.side_effect = acquire
        redis.exist.side_effect = lambda key: key in held
        redis.release_bounded_lease.side_effect = lambda *, name, member: held.discard(name)
        scope = {"type": "http", "asgi": {"spec_version": "2.3"}, "headers": []}
        disconnect = asyncio.Event()
        async def receive():
            await disconnect.wait()
            return {"type": "http.disconnect"}
        ids = {}
        async def send(frame):
            body = frame.get("body", b"")
            if b'"type":"run.started"' in body:
                data = json.loads(body.decode().removeprefix("data: "))
                ids.update(chat=data["conversation_id"], parent=data["data"]["user_message_id"])
        with patch.object(router.app, "redis", redis, create=True), \
             patch.object(router, "enforce_ai_run_rate_limit", return_value=SimpleNamespace(limit=10, remaining=9)), \
             patch.object(router, "acquire_ai_run_lease", return_value=(redis, "global")):
            response = await router.stream_run(AiRunRequest(message="first"), Request(scope), 1, service)
            run = asyncio.create_task(response(scope, receive, send))
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 3))
                disconnect.set()
                await asyncio.sleep(0)
                run.cancel()
                await asyncio.sleep(0)
                run.cancel()
                await asyncio.sleep(0)
                self.assertFalse(run.done())
                with self.assertRaises(HTTPException) as busy:
                    await router.edit_message(ids["parent"], AiMessageEditRequest(content="changed"), 1, service)
                self.assertEqual(busy.exception.status_code, 409)
                from fastapi import Response
                snapshot = await router.get_conversation(ids["chat"], Response(), 1, service)
                self.assertTrue(snapshot.data.history_pending)
                redis.release_bounded_lease.assert_not_called()
            finally:
                finish.set()
                try:
                    await run
                except asyncio.CancelledError:
                    pass
            self.assertEqual(redis.release_bounded_lease.call_count, 2)
            await router.edit_message(ids["parent"], AiMessageEditRequest(content="changed"), 1, service)
            saved = await repo.get_conversation(1, ids["chat"])
            self.assertEqual([m.blocks[0].text for m in saved.messages], ["changed"])
            self.assertFalse(held)

    async def test_snapshot_marks_uncertainty_before_read_and_stays_available_without_redis(self):
        from fastapi import Response
        from unittest.mock import Mock
        from src.modules.ai import router
        from src.modules.ai.repositories import InMemoryAiRepository
        from test_ai_service import configured_service, FakeRegistry

        repo = InMemoryAiRepository()
        service = await configured_service(repo, FakeRegistry())
        chat = await repo.create_conversation(7, "chat")
        redis = Mock()
        reads = []
        async def read(owner, key):
            reads.append("snapshot")
            redis.exist.return_value = False
            return await repo.get_conversation(owner, key)
        def check(key):
            reads.append("lease")
            return True
        redis.exist.side_effect = check
        with patch.object(router.app, "redis", redis, create=True), patch.object(service, "get_conversation", read):
            result = await router.get_conversation(chat.id, Response(), 7, service)
            self.assertEqual(reads, ["lease", "snapshot"])
            self.assertTrue(result.data.history_pending)
            redis.exist.side_effect = RuntimeError("offline")
            self.assertTrue((await router.get_conversation(chat.id, Response(), 7, service)).data.history_pending)
            redis.exist.side_effect = None
            self.assertIsNone((await router.get_conversation(chat.id, Response(), 7, service)).data.history_pending)

    async def test_asgi24_stop_cancels_silent_generation_without_waiting_for_a_send_error(self):
        from src.modules.ai import router
        from unittest.mock import AsyncMock
        computing, disconnect, closed = asyncio.Event(), asyncio.Event(), asyncio.Event()
        async def events():
            try:
                yield "first"
                computing.set()
                await asyncio.Event().wait()
            finally:
                closed.set()
        async def receive():
            await disconnect.wait()
            return {"type": "http.disconnect"}
        release = AsyncMock()
        response = router._RunResponse(events(), release=release)
        run = asyncio.create_task(response({"type": "http", "asgi": {"spec_version": "2.4"}}, receive, AsyncMock()))
        await asyncio.wait_for(computing.wait(), 2)
        disconnect.set()
        await asyncio.wait_for(run, 2)
        self.assertTrue(closed.is_set())
        release.assert_awaited_once()

    async def test_failed_asgi_send_closes_generator_and_releases_each_lease_once(self):
        from starlette.requests import ClientDisconnect
        from types import SimpleNamespace
        from unittest.mock import Mock
        from src.modules.ai import router
        from src.modules.ai.schemas import AiRunRequest

        scope = {"type": "http", "asgi": {"spec_version": "2.4"}, "headers": []}
        for stage, releases in (("http.response.start", 1), ("http.response.body", 2)):
            redis = Mock()
            async def send(frame):
                if frame["type"] == stage:
                    raise OSError("socket closed")
            with patch.object(router, "enforce_ai_run_rate_limit", return_value=SimpleNamespace(limit=2, remaining=1)), \
                 patch.object(router, "acquire_ai_run_lease", return_value=(redis, "global")):
                response = await router.stream_run(AiRunRequest(message="first"), Request(scope), 1, FakeService())
                with self.assertRaises(ClientDisconnect):
                    await response(scope, asyncio.Event().wait, send)
                self.assertEqual(redis.release_bounded_lease.call_count, releases)

    async def test_redis_cleanup_finishes_before_cancellation_propagates(self):
        from src.modules.ai import router as ai_router

        release_started = threading.Event()
        allow_release = threading.Event()
        release_finished = threading.Event()

        def slow_release():
            release_started.set()
            allow_release.wait(timeout=2)
            release_finished.set()

        task = asyncio.create_task(ai_router._await_sync_cleanup(slow_release))
        for _attempt in range(100):
            if release_started.is_set():
                break
            await asyncio.sleep(0.01)
        self.assertTrue(release_started.is_set())
        task.cancel()
        await asyncio.sleep(0)

        self.assertFalse(task.done())
        allow_release.set()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertTrue(release_finished.is_set())


if __name__ == "__main__":
    unittest.main()
