import asyncio
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import Mock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

import src.modules.ai.router as routes
from src.modules.ai.repositories import InMemoryAiRepository
from src.modules.ai.schemas import AiTextBlock
from src.modules.ai.service import AiService


class ConversationHistoryTests(unittest.TestCase):
    path = "/ai/v1/conversations"

    def setUp(self):
        self.repo = InMemoryAiRepository()
        self.service = AiService(self.repo, None)
        app = FastAPI()
        app.include_router(routes.router)
        app.dependency_overrides[routes.require_ai_user_id] = lambda: 7
        app.dependency_overrides[routes.get_ai_service] = lambda: self.service
        self.client = self.enterContext(TestClient(app))
        self.redis = Mock()
        self.redis.exist.return_value = False
        self.redis.acquire_bounded_lease.return_value = True
        self.enterContext(patch.object(routes.app, "redis", self.redis, create=True))

    def seed(self, name, title="历史", owner=7):
        chat = asyncio.run(self.repo.create_conversation(owner, title, conversation_id=name))
        chat.updated_at = datetime(2026, 12, 12, 4, 30, 1, 123456, tzinfo=timezone.utc)
        return chat

    def test_legacy_list_and_cursor_in_both_directions(self):
        for suffix in "cab":
            self.seed("conv_" + suffix, "50%_! 测试")
        self.seed("conv_other", owner=8)
        self.seed("conv_0", "5023! 测试")
        self.assertEqual(len(self.client.get(self.path).json()["data"]), 4)
        for order, expected in (("asc", "abc"), ("desc", "cba")):
            query = dict(q="  %_! ", limit=2, order=order)
            response = self.client.get(self.path, params=query)
            self.assertEqual(response.headers["Cache-Control"], "private, no-store")
            page = response.json()["data"]
            self.assertNotIn("messages", page[0])
            self.assertEqual(len(page), 2)
            query.update(cursor_time=page[-1]["updated_at"], cursor_id=page[-1]["id"])
            rest = self.client.get(self.path, params=query).json()["data"]
            self.assertEqual("".join(item["id"][-1] for item in page + rest), expected)
        for params in (dict(limit=101), dict(cursor_id="conv_a"), dict(order="random")):
            self.assertEqual(self.client.get(self.path, params=params).status_code, 422)

    def test_mutations_require_ownership_version_and_idle_conversation(self):
        self.seed("conv_a")
        self.seed("conv_other", owner=8)
        path = self.path + "/conv_a"
        rename = dict(title="  新标题  ", expected_revision=0)
        self.assertEqual(self.client.patch(self.path + "/conv_other", json=rename).status_code, 404)
        for body in (dict(title=" "), dict(title="x"*129), dict(title="a", archived=True), {}):
            self.assertEqual(self.client.patch(path, json={**body, "expected_revision": 0}).status_code, 422)
        self.redis.acquire_bounded_lease.return_value = False
        self.assertEqual(self.client.delete(path, params=dict(expected_revision=0)).status_code, 409)
        self.redis.release_bounded_lease.assert_not_called()
        self.redis.acquire_bounded_lease.return_value = True
        saved = self.client.patch(path, json=rename).json()["data"]
        self.assertEqual((saved["title"], saved["history_revision"]), ("新标题", 1))
        self.assertEqual(self.client.patch(path, json=rename).status_code, 409)
        self.assertEqual(self.client.delete(path, params=dict(expected_revision=0)).status_code, 409)
        self.assertEqual(self.redis.release_bounded_lease.call_count, 3)
        self.client.patch(path, json=dict(archived=True, expected_revision=1)).raise_for_status()
        self.assertEqual(self.client.get(self.path).json()["data"], [])
        item, = self.client.get(self.path, params=dict(archived=True)).json()["data"]
        self.assertTrue(item["archived"])
        self.assertEqual(self.client.get(path).status_code, 200)
        self.client.patch(path, json=dict(archived=False, expected_revision=2)).raise_for_status()
        self.assertEqual(len(self.client.get(self.path).json()["data"]), 1)
        self.client.delete(path, params=dict(expected_revision=3)).raise_for_status()
        self.assertEqual(self.client.get(path).status_code, 404)
        self.assertEqual(self.client.get(self.path).json()["data"], [])

    def test_message_pages_are_ordered_and_reject_mixed_revisions(self):
        chat = self.seed("conv_a")
        path = self.path + "/" + chat.id
        for i in range(9):
            asyncio.run(self.repo.append_message(7, chat.id, "assistant" if i % 2 else "user",
                                                 [AiTextBlock(text=str(i))]))
        self.assertEqual(self.client.get(path, params=dict(before=5, limit=4)).status_code, 422)
        full = self.client.get(path).json()["data"]
        self.assertEqual(len(full["messages"]), 9)
        for size in (1, 2, 4, 5, 10):
            query = dict(limit=size)
            seen = []
            while True:
                page = self.client.get(path, params=query).json()["data"]
                self.assertTrue(0 < len(page["messages"]) <= size)
                if size > 1:
                    self.assertEqual(page["messages"][0]["role"], "user")
                seen = page["messages"] + seen
                if "next_before" not in page:
                    break
                query.update(before=page["next_before"], revision=page["history_revision"])
            self.assertEqual(seen, full["messages"])
        self.client.patch(path, json=dict(title="编辑", expected_revision=9)).raise_for_status()
        self.assertEqual(self.client.get(path, params=dict(limit=4, before=7, revision=9)).status_code, 409)

    def test_feedback_follows_messages_through_reload_and_removal(self):
        chat = self.seed("conv_a")
        msg = asyncio.run(self.repo.append_message(7, chat.id, "assistant", [AiTextBlock(text="反馈")]))
        path = self.path + "/" + chat.id
        for value in ("like", "dislike", None, "like"):
            asyncio.run(self.repo.set_feedback(7, msg.id, value))
            for params in ({}, {"limit": 1}):
                saved = self.client.get(path, params=params).json()["data"]["messages"][0]
                self.assertEqual(saved.get("feedback"), value)
        self.client.delete(path, params=dict(expected_revision=1)).raise_for_status()
        self.assertIsNone(asyncio.run(self.repo.get_feedback(7, msg.id)))

    def test_long_transcript_reads_near_the_prompt_instead_of_loading_the_whole_chat(self):
        from src.modules.ai.schemas import AiRunRequest
        from test_ai_service import configured_service, FakeRegistry

        async def scenario():
            registry = FakeRegistry()
            service = await configured_service(self.repo, registry)
            chat = await self.repo.create_conversation(7, "long")
            for index in range(1000):
                await self.repo.append_message(7, chat.id, "user", [AiTextBlock(text=str(index))])
            with patch.object(self.repo, "read_window", wraps=self.repo.read_window) as read:
                async def run(**fields):
                    request = AiRunRequest(conversation_id=chat.id, message="next", **fields)
                    events = [e async for e in service.stream_run(7, request)]
                    self.assertEqual(events[-1].type, "message.completed")
                    self.assertEqual(read.await_count, 1)
                    self.assertLessEqual(read.await_args.args[2], 41)
                    read.reset_mock()
                    return [m["content"] for m in registry.provider.messages[-40:]]

                self.assertEqual(await run(), [str(i) for i in range(961, 1000)] + ["next"])
                parent = chat.messages[100]
                self.assertEqual(await run(parent_message_id=parent.id), [str(i) for i in range(61, 100)] + ["next"])
                for _ in range(48):
                    await self.repo.append_message(7, chat.id, "tool", [AiTextBlock(text="ignored")])
                history = await service._prompt_history(7, chat.id, chat.history_revision)
                self.assertEqual([m["content"] for m in history],
                                 [str(i) for i in range(62, 100)] + ["next", "hello world"])

        asyncio.run(scenario())
