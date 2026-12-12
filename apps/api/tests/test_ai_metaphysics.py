import asyncio
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, Mock, patch


API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

from src.modules.ai import metaphysics
from src.modules.ai.errors import AiDomainError
from src.modules.ai.repositories import InMemoryAiRepository
from src.modules.ai.schemas import AiRunRequest, AiSkillInput
from src.modules.ai.service import AiService


class RecordingProvider:
    async def stream(self, messages):
        self.messages = messages
        yield "这是对刚才结果的解释。"


class MetaphysicsChatTests(unittest.IsolatedAsyncioTestCase):
    async def test_availability_shares_real_probe_and_rechecks_incompatible_installations(self):
        availability = metaphysics.MetaphysicsAvailability()
        almanac = {"id": "almanac", "summary": "算例", "data": {"lunar_date": "廿五", "yi": [], "ji": []}}
        reply = {"ok": True, "module": "daily", "schema_version": "1.0", "data": {
            "date": "2000-01-01", "timezone": "Asia/Shanghai", "fortune": {"methods": [almanac]},
        }}
        with patch.object(metaphysics, "monotonic", return_value=100) as clock, patch.object(
            metaphysics, "_run_engine", new_callable=AsyncMock,
        ) as engine:
            engine.return_value = (0, json.dumps(reply).encode())
            self.assertEqual(await asyncio.gather(availability.check(), availability.check()), [True, True])
            engine.assert_awaited_once_with("daily", {"date": "2000-01-01", "timezone": "Asia/Shanghai"})
            clock.return_value += 61
            del reply["data"]["fortune"]
            engine.return_value = (0, json.dumps(reply).encode())
            self.assertFalse(await availability.check())
            self.assertFalse(await availability.check())
            self.assertEqual(engine.await_count, 2)
            clock.return_value += 61
            engine.side_effect = metaphysics._unavailable()
            self.assertFalse(await availability.check())
            self.assertEqual(engine.await_count, 3)

    async def test_calculation_skips_model_prompt_limits(self):
        repository = InMemoryAiRepository()
        service = AiService(repository, None)
        skills = [
            await repository.create_skill(17, AiSkillInput(name=str(i), instructions="x" * 6500))
            for i in range(5)
        ]
        selections = {"skill_ids": [skill.id for skill in skills]}
        ordinary = AiRunRequest(message="解释乾卦", **selections)
        events = [event async for event in service.stream_run(17, ordinary)]
        self.assertEqual(events[-1].data["code"], "AI_CUSTOM_INSTRUCTIONS_TOO_LARGE")
        command = AiRunRequest(message="/观象 易经 9 7 7 7 7 7", **selections)
        fixture = {
            "ok": True, "schema_version": "1.0", "module": "iching",
            "data": {"original": {"name": "乾", "king_wen_number": 1},
                     "changed": {"name": "姤", "king_wen_number": 44}, "changing_lines": [1]},
        }
        with patch.object(metaphysics, "_run_engine", return_value=(0, json.dumps(fixture).encode())):
            events = [event async for event in service.stream_run(17, command)]
        self.assertEqual(events[-1].type, "message.completed")
        saved = await repository.get_conversation(17, events[-1].conversation_id)
        self.assertIn("变卦：姤", saved.messages[-1].blocks[0].text)
        events = [event async for event in service.stream_run(None, command)]
        self.assertEqual(events[-1].data["code"], "AI_AUTH_REQUIRED")

    async def test_account_and_guest_followups_get_summary_without_birth_command(self):
        from test_ai_service import FakeRegistry, configured_service

        fixture = {
            "ok": True, "schema_version": "1.0", "module": "bazi",
            "data": {
                "status": "exact", "input": {"timezone": "Asia/Shanghai"},
                "candidates": [{"chart": {"pillars": {
                    key: {"gan_zhi": value} for key, value in
                    zip(("year", "month", "day", "hour"), ("乙酉", "戊子", "辛巳", "壬辰"))
                }}}],
            },
        }
        for user_id in (None, 17):
            with self.subTest(user_id=user_id):
                registry = FakeRegistry()
                registry.provider = RecordingProvider()
                repository = InMemoryAiRepository()
                service = await configured_service(repository, registry)
                command = "/观象八字 2005-12-23 08:37"
                with patch.object(metaphysics, "_run_engine", new_callable=AsyncMock) as engine:
                    engine.return_value = 0, json.dumps(fixture).encode()
                    events = [e async for e in service.stream_run(user_id, AiRunRequest(message=command))]
                    engine.assert_awaited_once_with("bazi", {
                        "calendar": "solar", "date": "2005-12-23", "time": "08:37", "timezone": "Asia/Shanghai",
                    })
                self.assertEqual([e.type for e in events], ["run.started", "content.delta", "message.completed"])
                self.assertEqual(events[0].data["provider"], "metaphysics")
                self.assertFalse(hasattr(registry.provider, "messages"))
                conversation_id = events[-1].conversation_id
                if user_id is not None:
                    conversation = await repository.get_conversation(user_id, conversation_id)
                    self.assertEqual(conversation.title, "观象研习")
                    self.assertEqual(conversation.messages[0].blocks[0].text, command)
                followup = AiRunRequest(conversation_id=conversation_id, message="日柱是什么意思？")
                second = [e async for e in service.stream_run(user_id, followup)]
                self.assertEqual(second[-1].type, "message.completed")
                history = json.dumps(registry.provider.messages, ensure_ascii=False)
                self.assertIn("日柱 辛巳", history)
                self.assertNotIn("2005-12-23", history)
                self.assertNotIn("08:37", history)

    async def test_missing_engine_and_malformed_commands_never_fall_back_to_a_model(self):
        service = AiService(InMemoryAiRepository(), None)
        with patch.dict(os.environ, SUN_WORLD_METAPHYSICS_CLI_PATH="/missing/观象/metaphysics"):
            events = [e async for e in service.stream_run(None, AiRunRequest(message="/观象 易经 9 7 7 7 7 7"))]
        self.assertEqual(events[-1].data["code"], "METAPHYSICS_UNAVAILABLE")
        with patch.object(metaphysics, "_run_engine") as engine:
            for command in ("/观象", "/观象八字 隐私文本", "/观象 易经 9", "/观象 黄历 2026-11-25 --input"):
                result = [e async for e in service.stream_run(None, AiRunRequest(message=command))]
                self.assertEqual(result[-1].data["blocks"][0]["text"], metaphysics.USAGE)
            engine.assert_not_called()
        with self.assertRaises(AiDomainError):
            service.validate_run_request(None, AiRunRequest(message="/观象", provider_profile_id="private"))

    async def test_unknown_time_and_ambiguous_civil_time_are_preserved(self):
        self.assertIsNone(metaphysics._parse("/观象 八字 2005-12-23")[1]["time"])
        params = metaphysics._parse("/观象 八字 2024-11-03 01:30 America/New_York fold=1")[1]
        self.assertEqual((params["timezone"], params["fold"]), ("America/New_York", 1))

    async def test_midnight_boundary_keeps_identical_year_and_month_names(self):
        candidates = []
        for day, hour in (("庚辰", "丙子"), ("辛巳", "戊子")):
            pillars = {"year": "乙酉", "month": "戊子", "day": day, "hour": hour}
            candidates.append({"chart": {"pillars": {k: {"gan_zhi": v} for k, v in pillars.items()}}})
        summary = metaphysics._summarize("bazi", {
            "status": "uncertain", "candidates": candidates, "input": {"timezone": "Asia/Shanghai"},
        })
        self.assertIn("年柱 乙酉 · 月柱 戊子 · 日柱 待定 · 时柱 待定", summary)

    async def test_process_receives_only_fixed_arguments_and_bounded_output(self):
        with tempfile.TemporaryDirectory() as directory:
            binary = Path(directory, "metaphysics")
            binary.write_text(f"#!{sys.executable}\nimport sys, os\n"
                              "assert sys.argv[1:] == ['iching', '--input', '-']\n"
                              "assert 'CHAT_TEST_SECRET' not in os.environ\n"
                              "assert sys.stdout.encoding.lower() == 'utf-8'\n"
                              "print(sys.stdin.read())\n")
            binary.chmod(0o700)
            with patch.dict(os.environ, SUN_WORLD_METAPHYSICS_CLI_PATH=str(binary),
                            CHAT_TEST_SECRET="test", PYTHONIOENCODING="ascii"):
                payload = {"lines": [9, 7, 7, 7, 7, 7]}
                code, output = await metaphysics._run_engine("iching", payload)
                self.assertEqual(code, 0)
                self.assertEqual(json.loads(output), payload)
                with patch.object(metaphysics, "MAX_OUTPUT", 8), self.assertRaises(AiDomainError):
                    await metaphysics._run_engine("iching", payload)

    async def test_cancelling_calculation_reaps_engine_process(self):
        with tempfile.TemporaryDirectory() as directory:
            pidfile = Path(directory, "pid")
            binary = Path(directory, "metaphysics")
            binary.write_text(f"#!{sys.executable}\nimport os, time\nfrom pathlib import Path\n"
                              f"Path({str(pidfile)!r}).write_text(str(os.getpid()))\ntime.sleep(30)\n")
            binary.chmod(0o700)
            with patch.dict(os.environ, SUN_WORLD_METAPHYSICS_CLI_PATH=str(binary)):
                task = asyncio.create_task(metaphysics._run_engine("iching", {}))
                try:
                    async with asyncio.timeout(5):
                        while not pidfile.exists() or not pidfile.read_text():
                            await asyncio.sleep(.01)
                    pid = int(pidfile.read_text())
                finally:
                    task.cancel()
                    with self.assertRaises(asyncio.CancelledError):
                        await task
                with self.assertRaises(ProcessLookupError):
                    os.kill(pid, 0)

    @unittest.skipUnless(os.name == "posix", "uses POSIX process groups and file locks")
    async def test_wrapped_engine_releases_descendant_on_cancel_and_timeout(self):
        import fcntl

        for cancel in (True, False):
            with self.subTest(cancel=cancel), tempfile.TemporaryDirectory() as directory:
                lockfile = Path(directory, "engine.lock")
                ready = Path(directory, "ready")
                binary = Path(directory, "metaphysics")
                child = (
                    "import fcntl, time\nfrom pathlib import Path\n"
                    f"lock = open({str(lockfile)!r}, 'w')\n"
                    "fcntl.flock(lock, fcntl.LOCK_EX)\n"
                    f"Path({str(ready)!r}).touch()\ntime.sleep(4)\n"
                )
                # For timeout the launcher exits before the engine. The engine
                # still owns stdout and belongs to the launcher's process group.
                binary.write_text(
                    f"#!{sys.executable}\nimport subprocess, sys\n"
                    f"child = subprocess.Popen([sys.executable, '-c', {child!r}])\n"
                    + ("child.wait()\n" if cancel else "")
                )
                binary.chmod(0o700)
                spawn = asyncio.create_subprocess_exec
                started = asyncio.Event()

                async def launch_when_ready(*args, **kwargs):
                    # Keep the two Python interpreters' startup outside the
                    # engine deadline. Preserve the real process group and pipes.
                    proc = await spawn(*args, **kwargs)
                    try:
                        while not ready.exists() or (not cancel and proc.returncode is None):
                            await asyncio.sleep(0.01)
                    except BaseException:
                        # Until we return, _run_engine cannot clean up this group.
                        await metaphysics._terminate_engine(proc)
                        raise
                    started.set()
                    return proc

                with patch.dict(os.environ, SUN_WORLD_METAPHYSICS_CLI_PATH=str(binary)), patch.object(
                    metaphysics, "ENGINE_TIMEOUT_SECONDS", 5 if cancel else 0.8,
                ), patch.object(asyncio, "create_subprocess_exec", launch_when_ready):
                    task = asyncio.create_task(metaphysics._run_engine("iching", {}))
                    task.add_done_callback(lambda _: started.set())
                    try:
                        async with asyncio.timeout(2):
                            await started.wait()
                        if task.done():
                            await task
                            self.fail("Engine returned before the descendant could be tested")
                        with lockfile.open("a") as lock, self.assertRaises(BlockingIOError):
                            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        if cancel:
                            task.cancel()
                        done, _ = await asyncio.wait({task}, timeout=2)
                        self.assertIn(task, done)
                        if cancel:
                            with self.assertRaises(asyncio.CancelledError):
                                await task
                        else:
                            with self.assertRaises(AiDomainError) as failure:
                                await task
                            self.assertEqual(failure.exception.code, "METAPHYSICS_TIMEOUT")
                        with lockfile.open("a") as lock:
                            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    finally:
                        task.cancel()
                        await asyncio.gather(task, return_exceptions=True)

    @unittest.skipUnless(os.name == "posix", "uses POSIX process groups")
    async def test_shutdown_is_bounded_if_stdout_never_closes(self):
        stream = asyncio.StreamReader()
        proc = Mock(pid=123, returncode=0, stdout=stream)
        with patch.object(metaphysics.os, "killpg") as kill_group, patch.object(
            metaphysics, "CLEANUP_TIMEOUT_SECONDS", 0.02,
        ):
            async with asyncio.timeout(1):
                await metaphysics._terminate_engine(proc)
        kill_group.assert_called_once_with(proc.pid, metaphysics.signal.SIGKILL)
