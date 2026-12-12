"""Ordinary chat results are diagnostics. No transcript, raw error or model address belongs here."""
import asyncio
import sys
import threading
import unittest
from contextlib import aclosing
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.core.request_context import reset_request_id, set_request_id
from src.modules.ai.errors import AiDomainError
from src.modules.ai.repositories import InMemoryAiRepository
from src.modules.ai.run_metrics import AiRunMetrics, observe_run
from src.modules.ai.run_outcomes import MySqlRunOutcomes, RunOutcome
from src.modules.ai.schemas import AiRunRequest
from test_ai_service import FakeRegistry, configured_service


USAGE = {"input_tokens": 16, "output_tokens": 20, "total_tokens": 36}


class OutcomesTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.sink = Mock()
        self.metrics = AiRunMetrics()
        self.patch = patch("src.modules.ai.run_metrics.audit_log.record")
        self.audit = self.patch.start()
        self.addCleanup(self.patch.stop)
        token = set_request_id("test-id")
        self.addCleanup(reset_request_id, token)

    async def service(self):
        self.registry = FakeRegistry()
        self.registry.provider.usage = USAGE
        self.repo = InMemoryAiRepository()
        service = await configured_service(self.repo, self.registry)
        service.outcomes = self.sink
        return service

    async def test_no_duplicate_record_when_events_repeat_or_close_after_completion(self):
        async def events():
            yield SimpleNamespace(type="message.completed", data={"usage": USAGE, "blocks": ["private"]})
            yield SimpleNamespace(type="run.failed", data={"message": "private"})

        async with aclosing(observe_run(events(), self.metrics, outcomes=self.sink)) as stream:
            self.assertEqual(len([event async for event in stream]), 2)
        self.sink.record.assert_called_once()
        item = self.sink.record.call_args.args[0]
        self.assertEqual((item.request_id, item.outcome, item.input_tokens, item.output_tokens),
                         ("test-id", "completed", 16, 20))
        self.assertNotIn("private", repr(item))
        self.assertEqual(self.metrics.snapshot().active, 0)
        self.audit.assert_called_once()

    async def test_unhandled_failure_never_stores_exception_text(self):
        async def events():
            yield SimpleNamespace(type="run.started", data={"provider": "private"})
            raise ValueError("private")

        with self.assertRaises(ValueError):
            async for _ in observe_run(events(), self.metrics, outcomes=self.sink):
                pass
        self.sink.record.assert_called_once()
        item = self.sink.record.call_args.args[0]
        self.assertNotIn("private", repr(item))
        self.assertEqual((item.code, item.outcome), ("AI_INTERNAL_ERROR", "failed"))

    async def test_actual_replay_of_saved_turn_does_not_create_another_attempt(self):
        service = await self.service()
        request = AiRunRequest(message="private transcript", client_turn_id="msg_" + uuid4().hex)
        original = [e async for e in service.stream_run(7, request)]
        self.assertEqual(original[-1].type, "message.completed")
        replay = [e async for e in service.stream_run(7, request)]
        self.assertTrue(replay[-1].data["replayed"])
        async with aclosing(service.stream_run(7, request)) as stream:
            self.assertTrue((await anext(stream)).data["replayed"])
        self.sink.record.assert_called_once()
        self.assertNotIn("private", repr(self.sink.record.call_args))

    async def test_failed_answer_write_keeps_reported_usage_off_the_error_wire(self):
        service = await self.service()
        original = self.repo.append_message

        async def save(user_id, conversation_id, role, *args, **kwargs):
            if role == "assistant":
                raise RuntimeError("private database message")
            return await original(user_id, conversation_id, role, *args, **kwargs)

        self.repo.append_message = save
        events = [e async for e in service.stream_run(7, AiRunRequest(message="private input"))]
        self.assertEqual(events[-1].type, "run.failed")
        self.assertNotIn("usage", events[-1].data)
        self.assertNotIn("private", repr(self.sink.record.call_args))
        row = self.sink.record.call_args.args[0]
        self.assertEqual((row.outcome, row.code, row.input_tokens, row.output_tokens),
                         ("failed", "AI_STORAGE_UNAVAILABLE", 16, 20))

    async def test_disconnect_after_reported_usage_and_before_completion(self):
        service = await self.service()
        closed = []

        async def stream_parts():
            try:
                yield "part"
                await asyncio.sleep(10)
            finally:
                closed.append(True)

        # Keep a strong reference to distinguish explicit close from GC.
        parts = stream_parts()
        self.registry.provider.stream = lambda _messages: parts
        async with aclosing(service.stream_run(None, AiRunRequest(message="private"))) as stream:
            self.assertEqual((await anext(stream)).type, "run.started")
            self.assertEqual((await anext(stream)).type, "content.delta")
        self.sink.record.assert_called_once()
        row = self.sink.record.call_args.args[0]
        self.assertEqual(closed, [True])
        self.assertEqual((row.outcome, row.input_tokens, row.output_tokens), ("cancelled", 16, 20))

    async def test_blank_model_result_cannot_replace_an_existing_reply(self):
        service = await self.service()
        first = [e async for e in service.stream_run(7, AiRunRequest(message="question"))]
        conv = first[0].conversation_id
        before = await self.repo.get_conversation(7, conv)

        async def blank(_):
            yield " \n"
        self.registry.provider.stream = blank
        edit = AiRunRequest(message="second", conversation_id=conv, parent_message_id=first[0].data["user_message_id"],
                            client_reply_id="msg_" + uuid4().hex, expected_history_revision=before.history_revision)
        events = [e async for e in service.stream_run(7, edit)]
        self.assertEqual(events[-1].type, "run.failed")
        self.assertEqual(events[-1].data["code"], "AI_PROVIDER_PROTOCOL_ERROR")
        self.assertEqual(self.sink.record.call_args.args[0].code, "AI_PROVIDER_FAILED")
        self.assertEqual((await self.repo.get_conversation(7, conv)).messages, before.messages)

    async def test_bad_usage_and_external_fields_are_not_counted_or_retained(self):
        for usage in (None, 12, {}, {**USAGE, "total_tokens": 35}, {**USAGE, "input_tokens": True},
                      {"input_tokens": -1, "output_tokens": 1, "total_tokens": 0},
                      {"input_tokens": 2**53, "output_tokens": 0, "total_tokens": 2**53}):
            row = RunOutcome.capture("private id\n", "failed", 0, {"code": "private", "usage": usage})
            self.assertEqual((row.request_id, row.input_tokens, row.output_tokens), (None, None, None))
            self.assertNotIn("private", repr(row))
        zero = RunOutcome.capture("", "completed", 0, {"usage": {k: 0 for k in USAGE}})
        self.assertEqual((zero.input_tokens, zero.output_tokens), (0, 0))
        for code in ("AI_GUEST_TURN_UNAVAILABLE", "AI_MESSAGE_NOT_EDITABLE", "AI_CONVERSATION_CHANGED"):
            self.assertEqual(RunOutcome.capture("", "failed", 0, {"code": code}).code, "AI_INVALID_REQUEST")

    async def test_stalled_db_is_bounded_and_does_not_hold_up_stream_close(self):
        started, release = threading.Event(), threading.Event()
        db = Mock()

        def stall(*_):
            started.set()
            release.wait(4)
            raise RuntimeError("private DB error")

        db.execute.side_effect = stall
        sink = MySqlRunOutcomes(db, capacity=1)
        service = await self.service()
        service.outcomes = sink
        try:
            with patch("src.modules.ai.run_outcomes.logger") as log:
                for _ in range(2):
                    async with aclosing(service.stream_run(None, AiRunRequest(message="hello"))) as stream:
                        await anext(stream)
                    self.assertTrue(await asyncio.to_thread(started.wait, 1))
                    self.assertFalse(release.is_set())
                release.set()
                await sink.close()
                self.assertEqual(db.execute.call_count, 1)
                self.assertNotIn("private", repr(log.mock_calls))
                self.assertTrue(log.warning.called)
        finally:
            release.set()
            await sink.close()

    async def test_bad_cursor_and_unavailable_database_do_not_silently_return_zero(self):
        db = Mock()
        db.unit_of_work.side_effect = RuntimeError("private")
        store = MySqlRunOutcomes(db)
        for invalid in ("", "garbage", "0" * 20 + ".1." + "0" * 20 + ".1"):
            with self.assertRaises(AiDomainError) as caught:
                store.snapshot(invalid)
            self.assertEqual(caught.exception.status_code, 400)
        db.unit_of_work.assert_not_called()
        with self.assertRaises(AiDomainError) as caught:
            store.snapshot()
        self.assertEqual(caught.exception.status_code, 503)
        self.assertNotIn("private", str(caught.exception))
