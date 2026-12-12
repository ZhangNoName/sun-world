"""Chat file contract verified against both memory and the isolated MySQL launcher."""
import base64
import io
import threading
import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError

from src.modules.ai import attachments
from src.modules.ai.attachments import prepare
from src.modules.ai.errors import AiDomainError
from src.modules.ai.repositories import InMemoryAiRepository
from src.modules.ai.router import get_ai_service, require_ai_user_id, router
from src.modules.ai.schemas import (AiAttachmentUpload, AiConversationChange, AiProviderCatalogInput,
                                    AiProviderProfileInput, AiRunRequest, AiTextBlock)
from test_ai_service import BrokenProvider, FakeRegistry, configured_service


def upload(name="札记.txt", data=b"project meeting at 10"):
    return AiAttachmentUpload(filename=name, data_base64=base64.b64encode(data).decode())


def picture(fmt="PNG"):
    out = io.BytesIO()
    Image.new("RGB", (8, 4), color="blue").save(out, format=fmt)
    return upload("sky." + fmt.lower(), out.getvalue())


def catalog(identifier="team-model", *, vision=True, model="test", **values):
    return AiProviderCatalogInput(id=identifier, name="Test", default_model=model,
                                  default_base_url="https://team.example.test/v1",
                                  supports_images=vision, auth_mode="none", **values)


async def run(service, message="请核对附件", *, user=7, model_id="team-model", **fields):
    req = AiRunRequest(message=message, model_id=model_id, **fields)
    return [event async for event in service.stream_run(user, req)]


async def exercise_files(case, repo):
    registry = FakeRegistry()
    service = await configured_service(repo, registry)
    await repo.create_provider_catalog_entry(catalog())
    await repo.create_provider_catalog_entry(catalog("other-model", vision=False))
    choices = {item.id: item.supports_images for item in await service.list_providers()}
    case.assertTrue(choices["team-model"])
    case.assertFalse(choices["other-model"])
    files = [upload(), picture()]
    turn = "msg_" + "1" * 32
    events = await run(service, client_turn_id=turn, attachments=files)
    case.assertEqual(events[-1].type, "message.completed", events[-1].data)
    cid = events[0].conversation_id
    mid = events[0].data["user_message_id"]
    prompt = registry.provider.messages[-1]["content"]
    case.assertIn("project meeting at 10", prompt[0]["text"])
    case.assertEqual(prompt[-1], {"type": "image_url", "image_url": {"url": "data:image/png;base64," + files[1].data_base64}})
    page = await repo.read_window(7, cid, 40)
    case.assertEqual(page.history_revision, 2)
    case.assertEqual([f.filename for f in page.messages[0].attachments], ["札记.txt", "sky.png"])
    case.assertNotIn(files[1].data_base64, page.model_dump_json())
    case.assertNotIn("project meeting at 10", page.model_dump_json())
    case.assertEqual((await service.download_attachment(7, mid, 1)).content, base64.b64decode(files[1].data_base64))
    for uid, index in [(8, 0), (7, 2), (7, -1)]:
        with case.assertRaises(AiDomainError) as error:
            await service.download_attachment(uid, mid, index)
        case.assertEqual(error.exception.status_code, 404)

    again = await run(service, client_turn_id=turn, attachments=files)
    case.assertTrue(again[-1].data.get("replayed"))
    clash = await run(service, client_turn_id=turn, attachments=[upload(data=b"new")])
    case.assertEqual(clash[-1].data["code"], "AI_EDIT_ID_CONFLICT")
    case.assertEqual(await repo.history_revision(7, cid), 2)
    await run(service, "follow up", conversation_id=cid)
    case.assertEqual(registry.provider.messages[-3]["content"], prompt)
    await run(service, "different", conversation_id=cid, model_id="other-model")
    case.assertNotIn("project meeting at 10", str(registry.provider.messages))
    case.assertNotIn("image_url", str(registry.provider.messages))
    other = await run(service, "new", conversation_id=cid, attachments=[upload(data=b"another")])
    later = other[0].data["user_message_id"]
    case.assertNotIn("project meeting at 10", str(registry.provider.messages))
    case.assertIn("another", registry.provider.messages[-1]["content"])

    change = await run(service, "edit", conversation_id=cid, parent_message_id=mid, model_id="other-model")
    case.assertEqual(change[-1].data["code"], "AI_ATTACHMENT_INVALID")
    case.assertEqual((await service.download_attachment(7, later, 0)).content, b"another")
    reply = await run(service, "rewrite", conversation_id=cid, parent_message_id=mid)
    case.assertEqual(reply[-1].type, "message.completed", reply[-1].data)
    case.assertIn("rewrite", registry.provider.messages[-1]["content"][0]["text"])
    case.assertEqual(registry.provider.messages[-1]["content"][-1], prompt[-1])
    case.assertEqual(len((await repo.get_conversation(7, cid)).messages), 2)
    with case.assertRaises(AiDomainError):
        await service.download_attachment(7, later, 0)
    revision = await repo.history_revision(7, cid)
    await repo.manage_conversation(7, cid, revision, AiConversationChange(archived=True, expected_revision=revision))
    case.assertEqual((await service.download_attachment(7, mid, 0)).content, b"project meeting at 10")
    await repo.manage_conversation(7, cid, revision + 1, None)
    with case.assertRaises(AiDomainError):
        await service.download_attachment(7, mid, 0)


class ChatAttachmentTests(unittest.IsolatedAsyncioTestCase):
    async def test_lifecycle(self):
        await exercise_files(self, InMemoryAiRepository())

    async def test_only_permitted_files_and_selections(self):
        for ext in ("csv", "json", "md", "txt"):
            self.assertEqual(prepare([upload("report." + ext)], "here", False)[0].info.filename, "report." + ext)
        for fmt in ("JPEG", "PNG", "WEBP"):
            self.assertTrue(prepare([picture(fmt)], "here", True)[0].image)
        for item in [upload("bad.doc"), upload("../name.txt"), upload("a.md", b"a\x00b"), upload(data=b"\xffabc"),
                     upload("x.md", b" " * 4), upload("a.txt", b"a" * 32769), upload("x.jpg", b"fake"),
                     upload("x.png", base64.b64decode(picture("JPEG").data_base64)),
                     AiAttachmentUpload(filename="x.md", data_base64="!!!!")]:
            with self.assertRaises(AiDomainError):
                prepare([item], "here", True)
        with self.assertRaises(AiDomainError):
            prepare([picture()], "here", False)
        with self.assertRaises(ValidationError):
            AiRunRequest(message="go", attachments=[upload()])
        with self.assertRaises(ValidationError):
            AiRunRequest(message="go", model_id="model", attachments=[upload()] * 4)
        with self.assertRaises(ValidationError):
            AiRunRequest(message="go", model_id="model", parent_message_id="parent", attachments=[upload()])
        self.assertNotIn(upload().data_base64, repr(AiRunRequest(message="go", model_id="mod", attachments=[upload()])))

    async def test_rejects_before_history_or_provider_call(self):
        repo = InMemoryAiRepository()
        registry = FakeRegistry()
        service = await configured_service(repo, registry)
        await repo.create_provider_catalog_entry(catalog(vision=False))
        for user, item in [(7, picture()), (7, upload("note.txt", b"\x00bad")), (None, upload())]:
            result = await run(service, user=user, attachments=[item])
            self.assertEqual(result[0].type, "run.failed")
        self.assertFalse(await repo.list_conversations(7))
        self.assertFalse(hasattr(registry.provider, "messages"))

    async def test_profile_and_credential_free_stream(self):
        repo = InMemoryAiRepository()
        registry = FakeRegistry()
        service = await configured_service(repo, registry)
        profile = await service.save_provider_profile(7, AiProviderProfileInput(
            provider="custom", name="Private", model="vision", base_url="https://example.test/v1",
            supports_images=True, is_default=True,
        ))
        result = await run(service, model_id=None, provider_profile_id=profile.id, attachments=[picture()])
        self.assertEqual(result[-1].type, "message.completed")
        self.assertNotIn("base64", str(result))
        follow = await run(service, "再看图", model_id=None, conversation_id=result[0].conversation_id)
        self.assertEqual(follow[-1].type, "message.completed")
        self.assertIn("image_url", str(registry.provider.messages))

    async def test_long_followup_cannot_silently_drop_source_material(self):
        repo, registry = InMemoryAiRepository(), FakeRegistry()
        service = await configured_service(repo, registry)
        await repo.create_provider_catalog_entry(catalog())
        result = await run(service, attachments=[upload(str(i)+".txt", b"a"*32768) for i in range(3)])
        self.assertEqual(result[-1].type, "message.completed")
        cid = result[0].conversation_id
        revision = await repo.history_revision(7, cid)
        turn = "msg_" + "b" * 32
        with patch.object(repo, "append_message", wraps=repo.append_message) as append:
            follow = await run(service, "x" * 2048, conversation_id=cid, client_turn_id=turn)
            append.assert_not_awaited()
        self.assertEqual(follow[-1].data["code"], "AI_ATTACHMENT_INVALID")
        self.assertIn("10 万字符", follow[-1].data["message"])
        self.assertNotIn("user_message_id", follow[-1].data)
        self.assertEqual(await repo.history_revision(7, cid), revision)
        with (patch.object(repo, "read_window", wraps=repo.read_window) as read,
              patch.object(repo, "message_files", wraps=repo.message_files) as files):
            short = await run(service, "再核对", conversation_id=cid, client_turn_id=turn)
            self.assertEqual(short[-1].type, "message.completed", short[-1].data)
            read.assert_awaited_once()
            files.assert_awaited_once()
        self.assertEqual(await repo.history_revision(7, cid), revision + 2)
        self.assertIn("a" * 32768, registry.provider.messages[-3]["content"])
        self.assertEqual(registry.provider.messages[-1]["content"], "再核对")

    async def test_recent_source_outside_character_budget_requires_new_material(self):
        repo, registry = InMemoryAiRepository(), FakeRegistry()
        service = await configured_service(repo, registry)
        await repo.create_provider_catalog_entry(catalog())
        first = await run(service, attachments=[upload()])
        cid = first[0].conversation_id
        await repo.append_message(7, cid, "assistant", [AiTextBlock(text="x" * 100_000)])
        failed = await run(service, "继续", conversation_id=cid)
        self.assertEqual(failed[-1].data["code"], "AI_ATTACHMENT_INVALID")
        self.assertEqual(await repo.history_revision(7, cid), 3)
        replacement = await run(service, "改用这个文件", conversation_id=cid, attachments=[upload(data=b"new")])
        self.assertEqual(replacement[-1].type, "message.completed", replacement[-1].data)
        self.assertIn("new", registry.provider.messages[-1]["content"])

    async def test_interrupted_first_turn_reuses_saved_question_and_files_once(self):
        repo, registry = InMemoryAiRepository(), FakeRegistry()
        service = await configured_service(repo, registry)
        await repo.create_provider_catalog_entry(catalog())
        request = {"client_turn_id": "msg_" + "a" * 32, "attachments": [upload()]}
        with patch.object(registry, "provider", BrokenProvider()):
            first = await run(service, **request)
        self.assertEqual(first[-1].type, "run.failed")
        cid = first[0].conversation_id
        self.assertEqual(await repo.history_revision(7, cid), 1)
        with (patch.object(repo, "read_window", wraps=repo.read_window) as read,
              patch.object(repo, "message_files", wraps=repo.message_files) as files):
            retry = await run(service, **request)
            self.assertEqual(retry[-1].type, "message.completed", retry[-1].data)
            self.assertEqual(retry[0].data["user_message_id"], first[0].data["user_message_id"])
            replay = await run(service, **request)
            self.assertTrue(replay[-1].data["replayed"])
            read.assert_awaited_once()
            files.assert_awaited_once()
        self.assertEqual(await repo.history_revision(7, cid), 2)
        self.assertEqual([m["role"] for m in registry.provider.messages], ["system", "user"])
        self.assertEqual(registry.provider.messages[-1]["content"].count("project meeting"), 1)

    async def test_disabled_image_input_blocks_same_destination_only(self):
        repo, registry = InMemoryAiRepository(), FakeRegistry()
        service = await configured_service(repo, registry)
        await repo.create_provider_catalog_entry(catalog())
        first = await run(service, "描述天空", attachments=[picture(), upload()])
        cid = first[0].conversation_id
        await repo.update_provider_catalog_entry("team-model", catalog(vision=False))
        rejected = await run(service, "继续", conversation_id=cid)
        self.assertEqual(rejected[-1].data["code"], "AI_ATTACHMENT_INVALID")
        self.assertIn("关闭图片输入", rejected[-1].data["message"])
        self.assertEqual(await repo.history_revision(7, cid), 2)
        await repo.update_provider_catalog_entry("team-model", catalog(vision=False, model="another"))
        changed = await run(service, "换个模型", conversation_id=cid)
        self.assertEqual(changed[-1].type, "message.completed", changed[-1].data)
        self.assertEqual(registry.provider.messages[-3], {"role": "user", "content": "描述天空"})
        self.assertNotIn("image_url", str(registry.provider.messages))
        self.assertNotIn("project meeting", str(registry.provider.messages))

    async def test_picture_encoding_only_during_prompt_assembly_off_the_event_loop(self):
        repo, registry = InMemoryAiRepository(), FakeRegistry()
        service = await configured_service(repo, registry)
        await repo.create_provider_catalog_entry(catalog())
        photo = picture()
        with patch.object(attachments.base64, "b64encode", wraps=base64.b64encode) as encode:
            prepare([photo], "here", True)
            encode.assert_not_called()

        main_thread = threading.get_ident()
        calls = []
        assemble = attachments.with_files

        def record(*args):
            calls.append(threading.get_ident())
            return assemble(*args)

        with patch.object(attachments, "with_files", record):
            first = await run(service, attachments=[photo])
            follow = await run(service, "继续", conversation_id=first[0].conversation_id)
        self.assertEqual(follow[-1].type, "message.completed", follow[-1].data)
        self.assertEqual(len(calls), 2)
        self.assertNotIn(main_thread, calls)

    async def test_invalid_attachments_do_not_consume_run_budget(self):
        from src.modules.ai import router as ai
        service = await configured_service(InMemoryAiRepository(), FakeRegistry())
        await service.repository.create_provider_catalog_entry(catalog(vision=False))
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_ai_service] = lambda: service
        app.dependency_overrides[ai.get_optional_ai_user_id] = lambda: 7
        with TestClient(app) as client, patch.object(ai, "enforce_ai_run_rate_limit") as budget:
            for file in [picture(), upload("doc.txt", b"\x00bad")]:
                result = client.post("/ai/v1/runs/stream", json={
                    "model_id": "team-model", "message": "hello", "attachments": [file.model_dump()],
                })
                self.assertEqual(result.status_code, 422)
            budget.assert_not_called()

    async def test_download_is_private_and_never_inline(self):
        service = await configured_service(InMemoryAiRepository(), FakeRegistry())
        await service.repository.create_provider_catalog_entry(catalog())
        result = await run(service, attachments=[upload()])
        mid = result[0].data["user_message_id"]
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_ai_service] = lambda: service
        with TestClient(app) as client:
            url = f"/ai/v1/messages/{mid}/attachments/0"
            app.dependency_overrides[require_ai_user_id] = lambda: 8
            self.assertEqual(client.get(url).status_code, 404)
            app.dependency_overrides[require_ai_user_id] = lambda: 7
            response = client.get(url)
            self.assertEqual(response.content, b"project meeting at 10")
            self.assertIn("private, no-store", response.headers["cache-control"])
            self.assertIn("attachment; filename*=UTF-8''", response.headers["content-disposition"])
            self.assertEqual(response.headers["x-content-type-options"], "nosniff")
