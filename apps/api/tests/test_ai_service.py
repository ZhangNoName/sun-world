import sys
from contextlib import aclosing
import unittest
from pathlib import Path
from unittest.mock import patch


API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))


class FakeProvider:
    async def stream(self, messages):
        self.messages = messages
        yield "hello "
        yield "world"


class FakeRegistry:
    def __init__(self):
        self.provider = FakeProvider()

    def resolve_default(self):
        from src.modules.ai.providers import ProviderConfig

        return ProviderConfig(
            provider="deepseek",
            model="deepseek-chat",
            base_url="https://api.deepseek.com/v1",
            api_key="secret",
        )

    def list_descriptors(self):
        from src.modules.ai.schemas import AiProviderDescriptor

        return [AiProviderDescriptor(id="deepseek", name="DeepSeek")]

    def create(self, _config):
        self.created_config = _config
        return self.provider


class BrokenProvider:
    async def stream(self, _messages):
        raise RuntimeError("upstream leaked secret")
        yield "unreachable"


class BrokenRegistry(FakeRegistry):
    def __init__(self):
        self.provider = BrokenProvider()


async def configured_service(repository, registry):
    from cryptography.fernet import Fernet

    from src.modules.ai.credentials import CredentialCipher
    from src.modules.ai.schemas import AiProviderCatalog
    from src.modules.ai.service import AiService

    cipher = CredentialCipher(Fernet.generate_key().decode("ascii"))
    catalog = AiProviderCatalog(
        id="deepseek",
        name="DeepSeek",
        default_base_url="https://api.deepseek.com",
        default_model="deepseek-chat",
        is_enabled=True,
    )
    encrypted_key = cipher.encrypt("test-global-key")

    async def get_default_provider_record():
        return catalog, encrypted_key

    repository.get_default_provider_record = get_default_provider_record
    return AiService(
        repository, registry, cipher, guest_provider_factory=lambda _effort: registry.provider,
    )


async def assert_concurrent_history_changes(case, repository):
    """Run two admitted generations, as happens after a Redis lease expires."""
    from src.modules.ai.schemas import AiRunRequest, AiTextBlock

    older = await configured_service(repository, FakeRegistry())
    newer = type(older)(repository, FakeRegistry(), older.cipher)
    for kind in ("edit", "continue"):
        chat = await repository.create_conversation(7, "chat")
        parent = await repository.append_message(7, chat.id, "user", [AiTextBlock(text="first")])
        await repository.append_message(7, chat.id, "assistant", [AiTextBlock(text="old")])
        request = AiRunRequest(conversation_id=chat.id, message="stale", parent_message_id=parent.id if kind == "edit" else None)
        async with aclosing(older.stream_run(7, request)) as run:
            case.assertEqual((await anext(run)).type, "run.started")
            case.assertEqual((await anext(run)).type, "content.delta")
            case.assertEqual((await anext(run)).type, "content.delta")
            # The second holder takes the same original parent, rewrites the
            # suffix and commits while the first response is ready to persist.
            events = [e async for e in newer.stream_run(7, AiRunRequest(
                conversation_id=chat.id, parent_message_id=parent.id, message="new revision"))]
            case.assertEqual(events[-1].type, "message.completed")
            before = (await repository.get_conversation(7, chat.id)).model_dump()
            revision = await repository.history_revision(7, chat.id)
            failed = [e async for e in run]
            case.assertEqual([e.type for e in failed], ["run.failed"])
            case.assertEqual(failed[0].data["code"], "AI_CONVERSATION_CHANGED")
            case.assertEqual((await repository.get_conversation(7, chat.id)).model_dump(), before)
            case.assertEqual(await repository.history_revision(7, chat.id), revision)


async def assert_edit_receipts(case, repository):
    from src.modules.ai.schemas import AiRunRequest, AiTextBlock
    from uuid import uuid4

    registry = FakeRegistry()
    service = await configured_service(repository, registry)
    chat = await repository.create_conversation(7, "chat")
    parent = await repository.append_message(7, chat.id, "user", [AiTextBlock(text="old")])
    key = "msg_" + uuid4().hex
    request = AiRunRequest(conversation_id=chat.id, parent_message_id=parent.id, message="edited", client_reply_id=key)
    async def run(req):
        return [e async for e in service.stream_run(7, req)]
    first = await run(request)
    case.assertEqual(first[-1].type, "message.completed")
    case.assertEqual(first[-1].message_id, key)
    await repository.append_message(7, chat.id, "user", [AiTextBlock(text="later round")])
    before = (await repository.get_conversation(7, chat.id)).model_dump()
    # An already committed request can be replayed even if the provider is now offline.
    with patch.object(registry, "create", side_effect=AssertionError("replayed model call")) as create:
        replay = await run(request)
        case.assertEqual([e.type for e in replay], ["run.started", "message.completed"])
        case.assertTrue(replay[-1].data["replayed"])
        case.assertEqual(replay[-1].data["blocks"], first[-1].data["blocks"])
        for change in ({"message": "other"}, {"model_id": "other-model"}, {"client_reply_id": parent.id}):
            clash = await run(request.model_copy(update=change))
            case.assertEqual(clash[-1].data["code"], "AI_EDIT_ID_CONFLICT")
        second = await repository.create_conversation(7, "other")
        target = await repository.append_message(7, second.id, "user", [AiTextBlock(text="elsewhere")])
        clash = await run(request.model_copy(update={"conversation_id": second.id, "parent_message_id": target.id}))
        case.assertEqual(clash[-1].data["code"], "AI_EDIT_ID_CONFLICT")
        other = await repository.create_conversation(8, "different owner")
        target = await repository.append_message(8, other.id, "user", [AiTextBlock(text="another user")])
        other_request = request.model_copy(update={"conversation_id": other.id, "parent_message_id": target.id})
        denied = [event async for event in service.stream_run(8, other_request)]
        case.assertEqual(denied[-1].data["code"], "AI_EDIT_ID_CONFLICT")
        create.assert_not_called()
    case.assertEqual((await repository.get_conversation(7, chat.id)).model_dump(), before)
    # A standalone legacy edit can remove the saved answer. Its original key
    # still cannot be applied again or reassigned to unrelated input.
    await repository.edit_message(7, parent.id, "legacy patch")
    case.assertEqual((await run(request))[-1].data["code"], "AI_CONVERSATION_CHANGED")
    case.assertEqual((await run(request.model_copy(update={"message": "other"})))[-1].data["code"], "AI_EDIT_ID_CONFLICT")


async def assert_turn_retry_safety(case, repository):
    from uuid import uuid4
    from src.modules.ai.schemas import AiRunRequest, AiTextBlock

    registry = FakeRegistry()
    service = await configured_service(repository, registry)
    async def run(request):
        return [event async for event in service.stream_run(7, request)]

    for first_turn in (True, False):
        chat = None if first_turn else await repository.create_conversation(7, "existing")
        request = AiRunRequest(message="question", conversation_id=None if first_turn else chat.id,
                               client_turn_id="msg_" + uuid4().hex)
        registry.provider = BrokenProvider()
        interrupted = await run(request)
        case.assertEqual(interrupted[-1].type, "run.failed")
        conversation_id = interrupted[0].conversation_id
        parent = interrupted[0].data["user_message_id"]
        registry.provider = FakeProvider()
        finished = await run(request)
        case.assertEqual(finished[0].data["user_message_id"], parent)
        case.assertEqual(finished[-1].type, "message.completed")
        with patch.object(registry, "create", side_effect=AssertionError("duplicate generation")):
            replay = await run(request)
            case.assertTrue(replay[-1].data["replayed"])
            case.assertEqual(replay[0].conversation_id, conversation_id)
            case.assertEqual(replay[-1].message_id, finished[-1].message_id)
            clash = await run(request.model_copy(update={"message": "different intent"}))
            case.assertEqual(clash[-1].data["code"], "AI_EDIT_ID_CONFLICT")
        snapshot = await repository.get_conversation(7, conversation_id)
        case.assertEqual([item.role for item in snapshot.messages], ["user", "assistant"])
        edit = AiRunRequest(message="tab A", conversation_id=conversation_id, parent_message_id=parent,
                            client_reply_id="msg_" + uuid4().hex, expected_history_revision=snapshot.history_revision)
        registry.provider = BrokenProvider()
        case.assertEqual((await run(edit))[-1].type, "run.failed")
        registry.provider = FakeProvider()
        await repository.append_message(7, conversation_id, "user", [AiTextBlock(text="tab B")])
        case.assertEqual((await run(edit))[-1].data["code"], "AI_CONVERSATION_CHANGED")
        after = await repository.get_conversation(7, conversation_id)
        case.assertEqual(after.messages[-1].blocks[0].text, "tab B")
        case.assertEqual(len(after.messages), 3)


class AiServiceTests(unittest.IsolatedAsyncioTestCase):
    async def test_ordinary_replay_and_stale_edit_retry(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        await assert_turn_retry_safety(self, InMemoryAiRepository())

    async def test_expired_holder_cannot_commit_to_changed_history(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        await assert_concurrent_history_changes(self, InMemoryAiRepository())

    async def test_edit_id_replays_committed_reply_without_rewriting_history(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        await assert_edit_receipts(self, InMemoryAiRepository())

    async def test_provider_transcript_keeps_recent_messages_with_a_hard_character_budget(self):
        from src.modules.ai.service import (
            MAX_PROVIDER_TRANSCRIPT_CHARACTERS,
            MAX_PROVIDER_TRANSCRIPT_MESSAGES,
            _bounded_provider_transcript,
        )

        messages = [
            {"role": "user", "content": str(index) + ("x" * 9_999)}
            for index in range(MAX_PROVIDER_TRANSCRIPT_MESSAGES + 10)
        ]
        bounded = _bounded_provider_transcript(messages)

        self.assertLessEqual(len(bounded), MAX_PROVIDER_TRANSCRIPT_MESSAGES)
        self.assertLessEqual(
            sum(len(message["content"]) for message in bounded),
            MAX_PROVIDER_TRANSCRIPT_CHARACTERS,
        )
        self.assertTrue(bounded[-1]["content"].startswith(str(len(messages) - 1)))

    async def test_uses_persisted_enabled_catalog_instead_of_builtin_descriptors(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiProviderCatalogInput
        from src.modules.ai.service import AiService

        repository = InMemoryAiRepository()
        await repository.create_provider_catalog_entry(
            AiProviderCatalogInput(
                id="team-provider",
                name="Team Provider",
                default_base_url="https://team.example.test/v1",
                default_model="team-chat",
                is_enabled=True,
                sort_order=5,
            )
        )
        await repository.create_provider_catalog_entry(
            AiProviderCatalogInput(
                id="disabled-provider",
                name="Disabled Provider",
                default_base_url="https://disabled.example.test/v1",
                default_model="disabled-chat",
                is_enabled=False,
                sort_order=1,
            )
        )

        descriptors = await AiService(repository, FakeRegistry()).list_providers()

        self.assertEqual([item.id for item in descriptors], ["team-provider"])
        self.assertEqual(descriptors[0].name, "Team Provider")

    async def test_returns_no_descriptors_when_catalog_is_empty(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.service import AiService

        descriptors = await AiService(InMemoryAiRepository(), FakeRegistry()).list_providers()

        self.assertEqual(descriptors, [])

    async def test_account_run_uses_the_encrypted_global_provider_record(self):
        from cryptography.fernet import Fernet

        from src.modules.ai.credentials import CredentialCipher
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiProviderCatalog, AiRunRequest
        from src.modules.ai.service import AiService

        cipher = CredentialCipher(Fernet.generate_key().decode("ascii"))
        repository = InMemoryAiRepository()
        catalog = AiProviderCatalog(
            id="deepseek",
            name="DeepSeek",
            default_base_url="https://api.deepseek.com",
            default_model="deepseek-chat",
            is_enabled=True,
        )

        async def get_default_provider_record():
            return catalog, cipher.encrypt("sk-global-secret")

        repository.get_default_provider_record = get_default_provider_record
        registry = FakeRegistry()
        service = AiService(repository, registry, cipher)

        _events = [
            event
            async for event in service.stream_run(
                user_id=7,
                request=AiRunRequest(message="Use global config"),
            )
        ]

        self.assertEqual(registry.created_config.provider, "deepseek")
        self.assertEqual(registry.created_config.api_key, "sk-global-secret")

    async def test_account_run_uses_keyless_catalog_default(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiProviderCatalogInput, AiRunRequest
        from src.modules.ai.service import AiService

        repository = InMemoryAiRepository()
        registry = FakeRegistry()
        service = AiService(repository, registry)
        with patch.dict(
            "os.environ",
            {
                "AI_PROVIDER_ALLOWED_INSECURE_ORIGINS": (
                    "http://211.141.18.165:6195"
                )
            },
        ):
            created = await service.create_provider_catalog_entry(
                AiProviderCatalogInput(
                    id="qwen-public",
                    name="Qwen Public",
                    default_base_url="http://211.141.18.165:6195/v1",
                    default_model="qwen38_27b",
                    auth_mode="none",
                    is_default=True,
                )
            )

        events = [
            event
            async for event in service.stream_run(
                user_id=7,
                request=AiRunRequest(message="Use public Qwen"),
            )
        ]

        self.assertTrue(created.is_default)
        self.assertFalse(created.has_api_key)
        self.assertFalse(hasattr(created, "api_key"))
        self.assertEqual(registry.created_config.provider, "qwen-public")
        self.assertEqual(registry.created_config.model, "qwen38_27b")
        self.assertEqual(registry.created_config.auth_mode, "none")
        self.assertIsNone(registry.created_config.api_key)
        self.assertEqual(events[-1].type, "message.completed")

    async def test_model_id_selects_an_enabled_system_model(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiProviderCatalogInput, AiRunRequest
        from src.modules.ai.service import AiService

        repository = InMemoryAiRepository()
        service = AiService(repository, FakeRegistry())
        await service.create_provider_catalog_entry(
            AiProviderCatalogInput(
                id="default-public",
                name="Default Public",
                default_base_url="https://default.example.test/v1",
                default_model="default-chat",
                auth_mode="none",
                is_default=True,
            )
        )
        await service.create_provider_catalog_entry(
            AiProviderCatalogInput(
                id="selected-public",
                name="Selected Public",
                default_base_url="https://selected.example.test/v1",
                default_model="selected-chat",
                auth_mode="none",
            )
        )

        _events = [
            event
            async for event in service.stream_run(
                user_id=7,
                request=AiRunRequest(
                    message="Use selected model",
                    model_id="selected-public",
                ),
            )
        ]

        self.assertEqual(service.providers.created_config.provider, "selected-public")
        self.assertEqual(service.providers.created_config.model, "selected-chat")

    async def test_model_id_rejects_a_disabled_system_model(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiProviderCatalogInput, AiRunRequest
        from src.modules.ai.service import AiService

        repository = InMemoryAiRepository()
        service = AiService(repository, FakeRegistry())
        await service.create_provider_catalog_entry(
            AiProviderCatalogInput(
                id="disabled-public",
                name="Disabled Public",
                default_base_url="https://disabled.example.test/v1",
                default_model="disabled-chat",
                auth_mode="none",
                is_enabled=False,
            )
        )

        events = [
            event
            async for event in service.stream_run(
                user_id=7,
                request=AiRunRequest(
                    message="Do not run this model",
                    model_id="disabled-public",
                ),
            )
        ]

        self.assertEqual(events[-1].type, "run.failed")
        self.assertEqual(events[-1].data["code"], "AI_RESOURCE_NOT_FOUND")
        self.assertFalse(hasattr(service.providers, "created_config"))

    async def test_bearer_catalog_requires_a_write_only_key(self):
        from cryptography.fernet import Fernet

        from src.modules.ai.credentials import CredentialCipher
        from src.modules.ai.errors import AiDomainError
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiProviderCatalogInput
        from src.modules.ai.service import AiService

        repository = InMemoryAiRepository()
        service = AiService(
            repository,
            FakeRegistry(),
            CredentialCipher(Fernet.generate_key().decode("ascii")),
        )
        with self.assertRaises(AiDomainError) as caught:
            await service.create_provider_catalog_entry(
                AiProviderCatalogInput(
                    id="bearer-provider",
                    name="Bearer Provider",
                    default_base_url="https://models.example.test/v1",
                    default_model="chat-model",
                    auth_mode="bearer",
                )
            )
        self.assertEqual(caught.exception.code, "AI_PROVIDER_CREDENTIAL_REQUIRED")

        created = await service.create_provider_catalog_entry(
            AiProviderCatalogInput(
                id="bearer-provider",
                name="Bearer Provider",
                default_base_url="https://models.example.test/v1",
                default_model="chat-model",
                auth_mode="bearer",
                api_key="write-only-secret",
                is_default=True,
            )
        )
        self.assertTrue(created.has_api_key)
        self.assertEqual(created.api_key_hint, "••••cret")
        self.assertNotIn("write-only-secret", created.model_dump_json())

    async def test_default_catalog_entry_requires_an_explicit_replacement(self):
        from src.modules.ai.errors import AiDomainError
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiProviderCatalogInput
        from src.modules.ai.service import AiService

        repository = InMemoryAiRepository()
        service = AiService(repository, FakeRegistry())
        default_value = AiProviderCatalogInput(
            id="first-public",
            name="First Public",
            default_base_url="https://first.example.test/v1",
            default_model="first-chat",
            auth_mode="none",
            is_default=True,
        )
        replacement_value = AiProviderCatalogInput(
            id="second-public",
            name="Second Public",
            default_base_url="https://second.example.test/v1",
            default_model="second-chat",
            auth_mode="none",
        )
        await service.create_provider_catalog_entry(default_value)
        await service.create_provider_catalog_entry(replacement_value)

        with self.assertRaises(AiDomainError) as update_error:
            await service.update_provider_catalog_entry(
                default_value.id,
                default_value.model_copy(update={"is_default": False}),
            )
        self.assertEqual(update_error.exception.code, "AI_PROVIDER_DEFAULT_REQUIRED")

        with self.assertRaises(AiDomainError) as delete_error:
            await service.delete_provider_catalog_entry(default_value.id)
        self.assertEqual(delete_error.exception.code, "AI_PROVIDER_DEFAULT_REQUIRED")

        switched = await service.update_provider_catalog_entry(
            replacement_value.id,
            replacement_value.model_copy(update={"is_default": True}),
        )
        await service.delete_provider_catalog_entry(default_value.id)

        self.assertTrue(switched.is_default)
        self.assertEqual(
            [item.id for item in await service.list_provider_catalog()],
            [replacement_value.id],
        )

    async def test_guest_stream_emits_monotonic_events_and_one_terminal_event(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest

        registry = FakeRegistry()
        usage = {"input_tokens": 16, "output_tokens": 20, "total_tokens": 36}
        registry.provider.usage = usage
        service = await configured_service(InMemoryAiRepository(), registry)

        events = [
            event
            async for event in service.stream_run(
                user_id=None,
                request=AiRunRequest(message="Say hello"),
            )
        ]

        self.assertEqual(
            [event.type for event in events],
            [
                "run.started",
                "content.delta",
                "content.delta",
                "message.completed",
            ],
        )
        self.assertEqual([event.sequence for event in events], [0, 1, 2, 3])
        self.assertEqual(events[0].data["provider"], "openai")
        self.assertEqual(events[0].data["model"], "gpt-6.1-sol")
        self.assertRegex(events[0].data["user_message_id"], r"^guest_turn_[0-9a-f]{32}$")
        self.assertEqual(events[-1].data["blocks"][0]["text"], "hello world")
        self.assertEqual(events[-1].data["usage"], usage)
        self.assertGreaterEqual(events[-1].data["duration_ms"], 0)

    async def test_guest_catalog_and_stream_do_not_load_site_or_personal_credentials(self):
        from unittest.mock import AsyncMock, Mock
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest
        from src.modules.ai.service import AiService

        repository = InMemoryAiRepository()
        repository.get_default_provider_record = AsyncMock(side_effect=AssertionError)
        repository.get_provider_profile_record = AsyncMock(side_effect=AssertionError)
        registry = FakeRegistry()
        guest_provider_factory = Mock(return_value=FakeProvider())
        service = AiService(
            repository, registry, guest_provider_factory=guest_provider_factory,
        )
        self.assertEqual(
            [row.id for row in await service.list_providers(guest=True)], ["openai-guest"]
        )
        for model, effort in [(None, None), ("openai-guest", "high")]:
            events = [event async for event in service.stream_run(
                None, AiRunRequest(message="hello", model_id=model, reasoning_effort=effort),
            )]
            self.assertEqual(events[-1].type, "message.completed")
        self.assertEqual(
            [call.args for call in guest_provider_factory.call_args_list],
            [("medium",), ("high",)],
        )
        repository.get_default_provider_record.assert_not_called()
        repository.get_provider_profile_record.assert_not_called()
        self.assertFalse(hasattr(registry, "created_config"))

    async def test_authenticated_stream_persists_user_and_assistant_messages(self):
        from src.modules.ai.providers import ReasoningSummaryPart
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest

        class SummaryProvider(FakeProvider):
            reasoning_summary = "final reasoning summary"

            async def stream(self, messages):
                yield ReasoningSummaryPart("initial")
                yield ReasoningSummaryPart("partial")
                async for text in super().stream(messages):
                    yield text

        registry = FakeRegistry()
        registry.provider = SummaryProvider()
        repository = InMemoryAiRepository()
        service = await configured_service(repository, registry)
        events = [
            event
            async for event in service.stream_run(
                user_id=7,
                request=AiRunRequest(message="Persist me"),
            )
        ]

        detail = await repository.get_conversation(7, events[0].conversation_id)
        self.assertEqual([message.role for message in detail.messages], ["user", "assistant"])
        self.assertEqual(events[1].data, {"delta": "", "reasoning_summary_part": "initial"})
        self.assertEqual(events[2].data, {"delta": "", "reasoning_summary_part": "partial"})
        self.assertEqual(events[-1].data["reasoning_summary"], "final reasoning summary")
        self.assertEqual(events[-1].data["blocks"][0]["text"], "hello world")
        self.assertEqual(detail.messages[-1].blocks[-1].payload, "final reasoning summary")

        async for _ in service.stream_run(
            7, AiRunRequest(message="Follow up", conversation_id=detail.id)
        ):
            pass
        self.assertIn({"role": "assistant", "content": "hello world"}, registry.provider.messages)
        self.assertNotIn("final reasoning summary", str(registry.provider.messages))

    async def test_initial_persistence_failure_is_a_terminal_run_failed_event(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest

        class FailingRepository(InMemoryAiRepository):
            async def append_message(self, *_args, **_kwargs):
                raise RuntimeError("database detail must not escape")

        repository = FailingRepository()
        conversation = await repository.create_conversation(7, "Existing")
        service = await configured_service(repository, FakeRegistry())

        events = [
            event
            async for event in service.stream_run(
                7,
                AiRunRequest(conversation_id=conversation.id, message="hello"),
            )
        ]

        self.assertEqual([event.type for event in events], ["run.failed"])
        self.assertEqual(events[0].data["code"], "AI_STORAGE_UNAVAILABLE")
        self.assertTrue(events[0].data["retryable"])
        self.assertNotIn("database detail", events[0].data["message"])
        self.assertEqual(
            (await repository.get_conversation(7, conversation.id)).messages,
            [],
        )

    async def test_assistant_persistence_failure_ends_with_run_failed_not_completed(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest

        class FailingAssistantRepository(InMemoryAiRepository):
            async def append_message(self, user_id, conversation_id, role, blocks, status="completed", **kwargs):
                if role == "assistant":
                    raise RuntimeError("insert failed")
                return await super().append_message(
                    user_id,
                    conversation_id,
                    role,
                    blocks,
                    status, **kwargs,
                )

        repository = FailingAssistantRepository()
        service = await configured_service(repository, FakeRegistry())

        events = [
            event
            async for event in service.stream_run(7, AiRunRequest(message="hello"))
        ]

        self.assertEqual(events[-1].type, "run.failed")
        self.assertEqual(events[-1].data["code"], "AI_STORAGE_UNAVAILABLE")
        self.assertNotIn("message.completed", [event.type for event in events])
        detail = await repository.get_conversation(7, events[0].conversation_id)
        self.assertEqual([message.role for message in detail.messages], ["user"])

    async def test_authenticated_run_uses_the_saved_default_profile(self):
        from cryptography.fernet import Fernet

        from src.modules.ai.credentials import CredentialCipher
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiProviderProfileInput, AiRunRequest
        from src.modules.ai.service import AiService

        cipher = CredentialCipher(Fernet.generate_key().decode("ascii"))
        repository = InMemoryAiRepository()
        registry = FakeRegistry()
        service = AiService(repository, registry, cipher)
        profile = await service.save_provider_profile(
            7,
            AiProviderProfileInput(
                provider="openrouter",
                name="My Router",
                base_url="https://openrouter.ai/api/v1",
                model="openai/gpt-4.1-mini",
                api_key="sk-user-private",
                is_default=True,
            ),
        )

        _events = [
            event
            async for event in service.stream_run(
                7,
                AiRunRequest(message="hello", provider_profile_id=profile.id),
            )
        ]

        self.assertEqual(registry.created_config.provider, "openrouter")
        self.assertEqual(registry.created_config.api_key, "sk-user-private")
        self.assertNotIn("sk-user-private", repr(registry.created_config))

    async def test_unexpected_provider_failure_is_sanitized_as_terminal_event(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest
        from src.modules.ai.service import AiService

        service = await configured_service(InMemoryAiRepository(), BrokenRegistry())
        events = [
            event
            async for event in service.stream_run(
                user_id=None,
                request=AiRunRequest(message="fail safely"),
            )
        ]

        self.assertEqual([event.type for event in events], ["run.started", "run.failed"])
        self.assertEqual(events[-1].data["code"], "AI_PROVIDER_UNAVAILABLE")
        self.assertTrue(events[-1].data["retryable"])
        self.assertNotIn("secret", events[-1].data["message"])

    async def test_profile_without_personal_key_keeps_its_selected_model(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiProviderProfileInput, AiRunRequest
        from src.modules.ai.service import AiService

        repository = InMemoryAiRepository()
        registry = FakeRegistry()
        service = await configured_service(repository, registry)
        profile = await service.save_provider_profile(
            7,
            AiProviderProfileInput(
                provider="openai-compatible",
                name="Compatible model",
                base_url="https://models.example.test/v1",
                model="custom-model",
                is_default=True,
            ),
        )

        _events = [
            event
            async for event in service.stream_run(
                7,
                AiRunRequest(message="hello", provider_profile_id=profile.id),
            )
        ]

        self.assertEqual(registry.created_config.provider, "openai-compatible")
        self.assertEqual(registry.created_config.model, "custom-model")
        self.assertIsNone(registry.created_config.api_key)

    async def test_follow_up_run_includes_persisted_conversation_history(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest
        from src.modules.ai.service import AiService

        registry = FakeRegistry()
        service = await configured_service(InMemoryAiRepository(), registry)
        first_events = [
            event
            async for event in service.stream_run(
                7,
                AiRunRequest(message="first"),
            )
        ]
        _second_events = [
            event
            async for event in service.stream_run(
                7,
                AiRunRequest(
                    conversation_id=first_events[0].conversation_id,
                    message="second",
                ),
            )
        ]

        self.assertEqual(
            registry.provider.messages[1:],
            [
                {"role": "user", "content": "first"},
                {"role": "assistant", "content": "hello world"},
                {"role": "user", "content": "second"},
            ],
        )

    async def test_guest_follow_up_keeps_bounded_in_memory_context(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest

        registry = FakeRegistry()
        service = await configured_service(InMemoryAiRepository(), registry)
        first_events = [
            event
            async for event in service.stream_run(
                None,
                AiRunRequest(conversation_id="guest-chat", message="first"),
            )
        ]
        _second_events = [
            event
            async for event in service.stream_run(
                None,
                AiRunRequest(
                    conversation_id=first_events[0].conversation_id,
                    message="second",
                ),
            )
        ]

        self.assertEqual(
            registry.provider.messages[1:],
            [
                {"role": "user", "content": "first"},
                {"role": "assistant", "content": "hello world"},
                {"role": "user", "content": "second"},
            ],
        )
        self.assertEqual(registry.provider.messages[0]["role"], "system")

    async def test_guest_transcript_is_bound_to_the_server_guest_session(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest

        registry = FakeRegistry()
        service = await configured_service(InMemoryAiRepository(), registry)
        _first = [
            event
            async for event in service.stream_run(
                None,
                AiRunRequest(conversation_id="claimed-id", message="private first"),
                guest_session_id="guest-session-a",
            )
        ]
        _second = [
            event
            async for event in service.stream_run(
                None,
                AiRunRequest(conversation_id="claimed-id", message="separate second"),
                guest_session_id="guest-session-b",
            )
        ]

        self.assertEqual(
            registry.provider.messages[1:],
            [{"role": "user", "content": "separate second"}],
        )

    async def test_guest_comparisons_keep_both_results_until_a_turn_is_replaced(self):
        import json
        from src.modules.ai import metaphysics
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest

        registry = FakeRegistry()
        service = await configured_service(InMemoryAiRepository(), registry)

        async def run(message, parent=None):
            request = AiRunRequest(conversation_id="comparison", message=message, parent_message_id=parent)
            events = [e async for e in service.stream_run(None, request, guest_session_id="session")]
            self.assertEqual(events[-1].type, "message.completed")
            return events[0].data["user_message_id"]

        async def engine(module, payload):
            name, ordinal = ("乾", 1) if payload["lines"][0] == 7 else ("坤", 2)
            hexagram = {"name": name, "king_wen_number": ordinal}
            return 0, json.dumps({
                "module": module, "ok": True, "schema_version": "1.0",
                "data": {"original": hexagram, "changed": hexagram, "changing_lines": []},
            }).encode()

        qian, kun = "/观象 易经 7 7 7 7 7 7", "/观象 易经 8 8 8 8 8 8"
        with patch.object(metaphysics, "_run_engine", engine):
            await run("先说明两种算例")
            original = await run(qian)
            await run(kun)
            await run("比较两个算例")
            comparison = [m["content"] for m in registry.provider.messages]
            self.assertTrue(any("本卦：乾" in message for message in comparison))
            self.assertTrue(any("本卦：坤" in message for message in comparison))
            self.assertEqual(await run(kun, original), original)
            self.assertEqual(await run(kun, original), original)
        await run("解释新卦")
        messages = registry.provider.messages
        self.assertTrue(all(set(message) == {"role", "content"} for message in messages))
        history = [m["content"] for m in messages]
        self.assertIn("先说明两种算例", history)
        self.assertNotIn("比较两个算例", history)
        self.assertFalse(any("本卦：乾" in message or "/观象" in message for message in history))
        self.assertEqual(sum("本卦：坤" in message for message in history), 1)

    async def test_guest_turn_requires_its_session_conversation_and_live_cache(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest

        registry = FakeRegistry()
        service = await configured_service(InMemoryAiRepository(), registry)

        async def run(session, conversation, message, parent=None):
            request = AiRunRequest(conversation_id=conversation, message=message, parent_message_id=parent)
            return [e async for e in service.stream_run(None, request, guest_session_id=session)]

        first = await run("session-a", "chat-a", "private")
        parent = first[0].data["user_message_id"]
        for session, chat in (("session-b", "chat-a"), ("session-a", "chat-b")):
            rejected = await run(session, chat, "try replacement", parent)
            self.assertEqual([e.type for e in rejected], ["run.failed"])
            self.assertEqual(rejected[0].data["code"], "AI_GUEST_TURN_UNAVAILABLE")
            self.assertNotIn("user_message_id", rejected[0].data)
        await run("session-a", "chat-a", "followup")
        self.assertIn({"role": "user", "content": "private"}, registry.provider.messages)
        with patch("src.modules.ai.service.GUEST_TRANSCRIPT_TTL_SECONDS", -1):
            expired = await run("session-a", "chat-a", "expired replacement", parent)
        self.assertEqual(expired[0].data["code"], "AI_GUEST_TURN_UNAVAILABLE")

    async def test_failed_or_cancelled_guest_edit_discards_old_suffix_and_can_retry(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest

        registry = FakeRegistry()
        service = await configured_service(InMemoryAiRepository(), registry)
        for mode in ("failed", "cancelled"):
            with self.subTest(mode=mode):
                def run(message, parent=None):
                    request = AiRunRequest(conversation_id=mode, message=message, parent_message_id=parent)
                    return service.stream_run(None, request, guest_session_id="guest")

                initial = [e async for e in run("original")]
                parent = initial[0].data["user_message_id"]
                registry.provider = BrokenProvider()
                edit = run("unfinished edit", parent)
                self.assertEqual((await anext(edit)).data["user_message_id"], parent)
                if mode == "failed":
                    self.assertEqual([e.type async for e in edit], ["run.failed"])
                else:
                    await edit.aclose()
                registry.provider = FakeProvider()
                followup = [e async for e in run("followup")]
                self.assertEqual(followup[-1].type, "message.completed")
                self.assertEqual(registry.provider.messages[1:], [{"role": "user", "content": "followup"}])
                retried = [e async for e in run("retry", parent)]
                self.assertEqual(retried[-1].type, "message.completed")
                self.assertEqual(registry.provider.messages[1:], [{"role": "user", "content": "retry"}])

    async def test_invalid_model_provider_failure_and_stop_preserve_entire_edited_history(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest

        repo, registry = InMemoryAiRepository(), FakeRegistry()
        service = await configured_service(repo, registry)
        async def run(**kwargs):
            return [e async for e in service.stream_run(7, AiRunRequest(**kwargs))]
        first = (await run(message="first"))[0]
        chat = first.conversation_id
        parent = first.data["user_message_id"]
        await run(message="second", conversation_id=chat)
        conversation = await repo.get_conversation(7, chat)
        original = conversation.model_dump()
        edit = dict(message="edited", conversation_id=chat, parent_message_id=parent)
        rejected = await run(**edit, model_id="retired-model")
        self.assertEqual([e.type for e in rejected], ["run.failed"])
        self.assertNotIn("user_message_id", rejected[0].data)
        self.assertEqual(conversation.model_dump(), original)

        registry.provider = BrokenProvider()
        failed = await run(**edit)
        self.assertEqual([e.type for e in failed], ["run.started", "run.failed"])
        self.assertTrue(failed[0].data["edit_pending"])
        self.assertEqual(conversation.model_dump(), original)

        registry.provider = FakeProvider()
        stream = service.stream_run(7, AiRunRequest(**edit))
        await anext(stream)
        self.assertEqual((await anext(stream)).type, "content.delta")
        await stream.aclose()
        self.assertEqual(conversation.model_dump(), original)
        success = await run(**edit)
        self.assertEqual(success[0].message_id, success[-1].message_id)
        self.assertEqual([m.blocks[0].text for m in conversation.messages], ["edited", "hello world"])

    async def test_regeneration_truncates_after_parent_without_duplicate_user_turn(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest
        from src.modules.ai.service import AiService

        repository = InMemoryAiRepository()
        registry = FakeRegistry()
        service = await configured_service(repository, registry)
        first_events = [
            event
            async for event in service.stream_run(7, AiRunRequest(message="first"))
        ]
        conversation_id = first_events[0].conversation_id
        before = await repository.get_conversation(7, conversation_id)
        parent_id = first_events[0].data["user_message_id"]
        self.assertEqual(parent_id, before.messages[0].id)

        regenerated = [
            event
            async for event in service.stream_run(
                7,
                AiRunRequest(
                    conversation_id=conversation_id,
                    parent_message_id=parent_id,
                    message="first",
                ),
            )
        ]

        self.assertEqual(regenerated[0].data["user_message_id"], parent_id)
        edited = await service.edit_message(7, parent_id, "edited first")
        events = [event async for event in service.stream_run(7, AiRunRequest(
            conversation_id=conversation_id, parent_message_id=edited.id, message="edited first",
        ))]
        self.assertEqual(events[-1].type, "message.completed")
        detail = await repository.get_conversation(7, conversation_id)
        self.assertEqual([message.role for message in detail.messages], ["user", "assistant"])
        self.assertEqual(detail.messages[0].id, parent_id)
        self.assertEqual(registry.provider.messages[1:], [{"role": "user", "content": "edited first"}])

    async def test_regeneration_rejects_mismatched_client_conversation_before_edit(self):
        from src.modules.ai.repositories import InMemoryAiRepository
        from src.modules.ai.schemas import AiRunRequest

        repository = InMemoryAiRepository()
        service = await configured_service(repository, FakeRegistry())
        first_events = [
            event
            async for event in service.stream_run(7, AiRunRequest(message="first"))
        ]
        real_conversation_id = first_events[0].conversation_id
        real_conversation = await repository.get_conversation(
            7,
            real_conversation_id,
        )
        parent_id = real_conversation.messages[0].id
        other_conversation = await repository.create_conversation(7, "Other")

        events = [
            event
            async for event in service.stream_run(
                7,
                AiRunRequest(
                    conversation_id=other_conversation.id,
                    parent_message_id=parent_id,
                    message="tampered",
                ),
            )
        ]

        self.assertEqual([event.type for event in events], ["run.failed"])
        self.assertEqual(events[0].data["code"], "AI_CONVERSATION_MISMATCH")
        unchanged = await repository.get_conversation(7, real_conversation_id)
        self.assertEqual(
            [message.role for message in unchanged.messages],
            ["user", "assistant"],
        )
        self.assertEqual(unchanged.messages[0].blocks[0].text, "first")


if __name__ == "__main__":
    unittest.main()
