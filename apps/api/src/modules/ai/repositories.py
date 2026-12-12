from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone
from typing import Protocol
from uuid import uuid4

from pymysql.err import IntegrityError
from pydantic import TypeAdapter

from . import attachments
from .agent_history import require_ordinary_conversation
from .errors import AiDomainError, require_history_revision
from .schemas import (
    AiContentBlock,
    AiConversation,
    AiConversationSummary,
    AiConversationChange,
    AiHistoryQuery,
    AiMessage,
    AiPersona,
    AiPersonaInput,
    AiProviderCatalog,
    AiProviderCatalogInput,
    AiProviderProfile,
    AiProviderProfileInput,
    AiSkill,
    AiSkillInput,
    AiTextBlock,
)


BLOCKS_ADAPTER = TypeAdapter(list[AiContentBlock])


def _check_edit_receipt(saved_hash, request_hash, blocks):
    if saved_hash != request_hash:
        raise AiDomainError("AI_EDIT_ID_CONFLICT", "This reply ID is already in use.", status_code=409)
    if blocks is None:
        raise AiDomainError("AI_CONVERSATION_CHANGED", "The saved edit was replaced. Reload the conversation.", status_code=409)
    if isinstance(blocks, str):
        blocks = json.loads(blocks)
    return BLOCKS_ADAPTER.validate_python(blocks)


def _insert_receipt(uow, message_id, request_hash):
    try:
        uow.execute("INSERT INTO ai_edit_receipts (reply_id, request_hash) VALUES (%s, %s)", (message_id, request_hash))
    except IntegrityError as error:
        if error.args[0] != 1062:
            raise
        raise AiDomainError("AI_EDIT_ID_CONFLICT", "This reply ID is already in use.", status_code=409) from error


class AiRepository(Protocol):
    async def create_conversation(self, user_id: int, title: str, *, conversation_id: str | None = None) -> AiConversation: ...
    async def list_conversations(self, user_id: int, query: AiHistoryQuery | None = None) -> list[AiConversationSummary]: ...
    async def read_window(self, user_id: int, conversation_id: str, limit: int, before: int | None = None,
                          revision: int | None = None) -> AiConversation: ...
    async def manage_conversation(self, user_id: int, conversation_id: str, expected_revision: int,
                                  change: AiConversationChange | None) -> AiConversationSummary | None: ...
    async def get_conversation(self, user_id: int, conversation_id: str) -> AiConversation: ...
    async def resolve_conversation_id(self, user_id: int, conversation_id: str) -> str: ...
    async def history_revision(self, user_id: int, conversation_id: str) -> int: ...
    async def replay_edit(self, reply_id: str, request_hash: str) -> list[AiContentBlock] | None: ...
    async def complete_edit(
        self, user_id: int, parent_id: str, content: str, reply_id: str, blocks: list[AiContentBlock],
        *, expected_revision: int | None = None, request_hash: str | None = None, conversation_id: str | None = None,
    ) -> AiMessage: ...
    async def resolve_message_id(self, user_id: int, message_id: str) -> str: ...
    async def edit_sequence(self, user_id: int, conversation_id: str, message_id: str) -> int: ...
    async def get_message_conversation_id(self, user_id: int, message_id: str) -> str: ...
    async def message_files(self, user_id: int, message_id: str, ordinal: int | None = None) -> list[attachments.ChatFile]: ...

    async def append_message(
        self,
        user_id: int,
        conversation_id: str,
        role: str,
        blocks: list[AiContentBlock],
        status: str = "completed",
        *,
        expected_revision: int | None = None,
        message_id: str | None = None, request_hash: str | None = None,
        files: tuple[attachments.ChatFile, ...] = (), new_title: str | None = None,
    ) -> AiMessage: ...
    async def set_feedback(self, user_id: int, message_id: str, value: str | None) -> None: ...
    async def get_feedback(self, user_id: int, message_id: str) -> str | None: ...
    async def list_provider_catalog(self) -> list[AiProviderCatalog]: ...
    async def create_provider_catalog_entry(
        self,
        value: AiProviderCatalogInput,
        encrypted_key: str | None = None,
        key_hint: str | None = None,
    ) -> AiProviderCatalog: ...
    async def update_provider_catalog_entry(
        self,
        provider_id: str,
        value: AiProviderCatalogInput,
        encrypted_key: str | None = None,
        key_hint: str | None = None,
        replace_key: bool = False,
    ) -> AiProviderCatalog: ...
    async def delete_provider_catalog_entry(self, provider_id: str) -> None: ...
    async def get_default_provider_record(self) -> tuple[AiProviderCatalog, str | None] | None: ...
    async def get_provider_catalog_record(
        self,
        provider_id: str,
    ) -> tuple[AiProviderCatalog, str | None]: ...
    async def list_provider_profiles(self, user_id: int) -> list[AiProviderProfile]: ...
    async def save_provider_profile(
        self,
        user_id: int,
        value: AiProviderProfileInput,
        encrypted_key: str | None,
        key_hint: str | None,
    ) -> AiProviderProfile: ...
    async def get_provider_profile_record(
        self,
        user_id: int,
        profile_id: str | None,
    ) -> tuple[AiProviderProfile, str | None] | None: ...
    async def list_personas(self, user_id: int) -> list[AiPersona]: ...
    async def create_persona(self, user_id: int, value: AiPersonaInput) -> AiPersona: ...
    async def get_persona(self, user_id: int, persona_id: str) -> AiPersona: ...
    async def update_persona(
        self,
        user_id: int,
        persona_id: str,
        value: AiPersonaInput,
    ) -> AiPersona: ...
    async def delete_persona(self, user_id: int, persona_id: str) -> None: ...
    async def list_skills(self, user_id: int) -> list[AiSkill]: ...
    async def create_skill(self, user_id: int, value: AiSkillInput) -> AiSkill: ...
    async def get_skill(self, user_id: int, skill_id: str) -> AiSkill: ...
    async def get_skills(self, user_id: int, skill_ids: list[str]) -> list[AiSkill]: ...
    async def update_skill(
        self,
        user_id: int,
        skill_id: str,
        value: AiSkillInput,
    ) -> AiSkill: ...
    async def delete_skill(self, user_id: int, skill_id: str) -> None: ...
    async def edit_message(
        self, user_id: int, message_id: str, content: str, *, expected_revision=None, conversation_id=None,
    ) -> AiMessage: ...


def _id(prefix: str) -> str:
    return f"{prefix}_{uuid4().hex}"


def _summary(conversation: AiConversation) -> AiConversationSummary:
    # Do not serialize the full transcript just to populate the sidebar.
    return AiConversationSummary(**{key: getattr(conversation, key) for key in AiConversationSummary.model_fields})


def _page(conversation: AiConversation, messages: list[AiMessage], limit: int) -> AiConversation:
    visible = messages[-limit:]
    # Leave the first reply with its question for the next page when possible.
    if (limit >= 2 and len(messages) > limit and visible[0].role == "assistant"
            and messages[-limit - 1].role == "user"):
        visible = visible[1:]
    return conversation.model_copy(update={
        "messages": visible, "next_before": visible[0].sequence if len(messages) > limit else None,
    })


class InMemoryAiRepository:
    def __init__(self):
        self._files: dict[str, tuple[attachments.ChatFile, ...]] = {}
        self._edit_receipts: dict[str, str] = {}
        self._conversations: dict[str, tuple[int, AiConversation]] = {}
        self._deleted_conversations: set[str] = set()
        self._profiles: dict[str, tuple[int, AiProviderProfile, str | None]] = {}
        self._provider_catalog: dict[str, AiProviderCatalog] = {}
        self._provider_catalog_secrets: dict[str, str | None] = {}
        self._personas: dict[str, tuple[int, AiPersona]] = {}
        self._skills: dict[str, tuple[int, AiSkill]] = {}

    async def create_conversation(self, user_id: int, title: str, *, conversation_id: str | None = None) -> AiConversation:
        conversation = AiConversation(id=conversation_id or _id("conv"), title=title, history_revision=0, archived=False)
        require_ordinary_conversation(conversation.id)
        if conversation.id in self._conversations or conversation.id in self._deleted_conversations:
            raise AiDomainError("AI_CONVERSATION_CHANGED", "Conversation already exists.", status_code=409)
        self._conversations[conversation.id] = (user_id, conversation)
        return conversation

    async def list_conversations(self, user_id: int, query: AiHistoryQuery | None = None) -> list[AiConversationSummary]:
        query = query or AiHistoryQuery()
        needle = query.q.strip().casefold()
        descending = query.order == "desc"
        cursor = query.cursor_time
        if cursor is not None and cursor.tzinfo is None:
            cursor = cursor.replace(tzinfo=timezone.utc)
        items = []
        for owner, item in self._conversations.values():
            if owner != user_id or bool(item.archived) != query.archived or needle not in item.title.casefold():
                continue
            if cursor is not None:
                key, boundary = (item.updated_at, item.id), (cursor, query.cursor_id)
                if (key >= boundary if descending else key <= boundary):
                    continue
            items.append(item)
        items.sort(key=lambda item: (item.updated_at, item.id), reverse=descending)
        return [_summary(item) for item in items[:query.limit]]

    async def read_window(self, user_id: int, conversation_id: str, limit: int, before: int | None = None,
                          revision: int | None = None) -> AiConversation:
        conversation = await self.get_conversation(user_id, conversation_id)
        require_history_revision(conversation.history_revision or 0, revision)
        messages = conversation.messages
        if before is not None:
            messages = [message for message in messages if message.sequence < before]
        return _page(conversation, messages, limit)

    async def manage_conversation(self, user_id: int, conversation_id: str, expected_revision: int,
                                  change: AiConversationChange | None) -> AiConversationSummary | None:
        conversation = await self.get_conversation(user_id, conversation_id)
        require_history_revision(conversation.history_revision or 0, expected_revision)
        if change is None:
            for message in conversation.messages:
                self._files.pop(message.id, None)
            self._deleted_conversations.add(conversation_id)
            del self._conversations[conversation_id]
            return None
        if change.title is not None:
            conversation.title = change.title
        else:
            conversation.archived = change.archived
        conversation.updated_at = datetime.now(timezone.utc)
        conversation.history_revision = expected_revision + 1
        return _summary(conversation)

    async def get_conversation(self, user_id: int, conversation_id: str) -> AiConversation:
        found = self._conversations.get(conversation_id)
        if found is None or found[0] != user_id:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Conversation not found.", status_code=404)
        return found[1]

    async def resolve_conversation_id(self, user_id: int, conversation_id: str) -> str:
        return (await self.get_conversation(user_id, conversation_id)).id

    async def history_revision(self, user_id: int, conversation_id: str) -> int:
        conversation = await self.get_conversation(user_id, conversation_id)
        return conversation.history_revision or 0

    async def replay_edit(self, reply_id: str, request_hash: str) -> list[AiContentBlock] | None:
        saved_hash = self._edit_receipts.get(reply_id)
        message = next((m for _, c in self._conversations.values() for m in c.messages if m.id == reply_id), None)
        if saved_hash is None and message is None:
            return None
        return _check_edit_receipt(saved_hash, request_hash, message.blocks if message else None)

    async def complete_edit(
        self, user_id: int, parent_id: str, content: str, reply_id: str, blocks: list[AiContentBlock],
        *, expected_revision: int | None = None, request_hash: str | None = None, conversation_id: str | None = None,
    ) -> AiMessage:
        conversation_id = conversation_id or await self.get_message_conversation_id(user_id, parent_id)
        conversation = await self.get_conversation(user_id, conversation_id)
        require_history_revision(conversation.history_revision or 0, expected_revision)
        if request_hash is not None and await self.replay_edit(reply_id, request_hash) is not None:
            raise AiDomainError("AI_CONVERSATION_CHANGED", "The edit was already committed.", status_code=409)
        parent = next(message for message in conversation.messages if message.id == parent_id)
        reply = AiMessage(id=reply_id, conversation_id=conversation_id, role="assistant",
                          blocks=blocks, sequence=parent.sequence + 1, status="completed")
        await self.edit_message(user_id, parent_id, content)
        conversation.messages.append(reply)
        if request_hash is not None:
            self._edit_receipts[reply_id] = request_hash
        return reply

    async def resolve_message_id(self, user_id: int, message_id: str) -> str:
        await self.get_message_conversation_id(user_id, message_id)
        return message_id

    async def edit_sequence(self, user_id: int, conversation_id: str, message_id: str) -> int:
        chat = await self.get_conversation(user_id, conversation_id)
        for message in chat.messages:
            if message.id == message_id and message.role == "user":
                return message.sequence
        raise AiDomainError("AI_MESSAGE_NOT_EDITABLE", "Only user messages can be edited.", status_code=409)

    async def get_message_conversation_id(self, user_id: int, message_id: str) -> str:
        for owner, conversation in self._conversations.values():
            if owner == user_id and any(
                message.id == message_id for message in conversation.messages
            ):
                return conversation.id
        raise AiDomainError(
            "AI_RESOURCE_NOT_FOUND",
            "Message not found.",
            status_code=404,
        )

    async def append_message(
        self,
        user_id: int,
        conversation_id: str,
        role: str,
        blocks: list[AiContentBlock],
        status: str = "completed",
        *,
        expected_revision: int | None = None,
        message_id: str | None = None, request_hash: str | None = None,
        files: tuple[attachments.ChatFile, ...] = (), new_title: str | None = None,
    ) -> AiMessage:
        if new_title is not None:
            # Check the receipt before opening a new conversation.
            if request_hash is not None and await self.replay_edit(message_id, request_hash) is not None:
                raise AiDomainError("AI_CONVERSATION_CHANGED", "Turn already saved.", status_code=409)
            await self.create_conversation(user_id, new_title, conversation_id=conversation_id)
        conversation = await self.get_conversation(user_id, conversation_id)
        require_history_revision(conversation.history_revision or 0, expected_revision)
        if request_hash is not None:
            if await self.replay_edit(message_id, request_hash) is not None:
                raise AiDomainError("AI_CONVERSATION_CHANGED", "Turn already saved.", status_code=409)
            self._edit_receipts[message_id] = request_hash
        stamp = datetime.now(timezone.utc)
        message = AiMessage(
            id=message_id or _id("msg"),
            conversation_id=conversation_id,
            role=role,
            blocks=blocks,
            sequence=len(conversation.messages) + 1,
            status=status,
            created_at=stamp,
            updated_at=stamp,
        )
        if files:
            self._files[message.id] = files
            message.attachments = [item.info for item in files]
        conversation.messages.append(message)
        conversation.history_revision = (conversation.history_revision or 0) + 1
        conversation.updated_at = stamp
        return message

    async def set_feedback(self, user_id: int, message_id: str, value: str | None) -> None:
        message = self._owned_message(user_id, message_id)
        if message is None:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Message not found.", status_code=404)
        message.feedback = value

    async def message_files(self, user_id, message_id, ordinal=None):
        message = self._owned_message(user_id, message_id)
        if not message or message.role != "user":
            return []
        files = self._files.get(message_id, ())
        return [item for i, item in enumerate(files) if ordinal is None or i == ordinal]

    def _owned_message(self, user_id: int, message_id: str) -> AiMessage | None:
        return next((
            message for owner, chat in self._conversations.values() if owner == user_id
            for message in chat.messages if message.id == message_id
        ), None)

    async def get_feedback(self, user_id: int, message_id: str) -> str | None:
        message = self._owned_message(user_id, message_id)
        return message.feedback if message else None

    async def list_provider_catalog(self) -> list[AiProviderCatalog]:
        return sorted(self._provider_catalog.values(), key=lambda item: (item.sort_order, item.id))

    async def create_provider_catalog_entry(
        self,
        value: AiProviderCatalogInput,
        encrypted_key: str | None = None,
        key_hint: str | None = None,
    ) -> AiProviderCatalog:
        if value.id in self._provider_catalog:
            raise AiDomainError("AI_PROVIDER_ALREADY_EXISTS", "Provider already exists.", status_code=409)
        if value.is_default:
            for provider_id, entry in list(self._provider_catalog.items()):
                self._provider_catalog[provider_id] = entry.model_copy(
                    update={"is_default": False}
                )
        catalog_entry = AiProviderCatalog(
            **value.model_dump(),
            has_api_key=encrypted_key is not None,
            api_key_hint=key_hint,
        )
        self._provider_catalog[catalog_entry.id] = catalog_entry
        self._provider_catalog_secrets[catalog_entry.id] = encrypted_key
        return catalog_entry

    async def update_provider_catalog_entry(
        self,
        provider_id: str,
        value: AiProviderCatalogInput,
        encrypted_key: str | None = None,
        key_hint: str | None = None,
        replace_key: bool = False,
    ) -> AiProviderCatalog:
        existing = self._provider_catalog.get(provider_id)
        if existing is None:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Provider not found.", status_code=404)
        if value.is_default:
            for current_id, entry in list(self._provider_catalog.items()):
                if current_id != provider_id:
                    self._provider_catalog[current_id] = entry.model_copy(
                        update={"is_default": False}
                    )
        secret = (
            encrypted_key
            if replace_key
            else self._provider_catalog_secrets.get(provider_id)
        )
        if "supports_images" not in value.model_fields_set:
            value = value.model_copy(update={"supports_images": existing.supports_images})
        catalog_entry = AiProviderCatalog(
            **value.model_dump(),
            has_api_key=secret is not None,
            api_key_hint=(
                key_hint
                if replace_key
                else existing.api_key_hint
            ),
            created_at=existing.created_at,
            updated_at=datetime.now(timezone.utc),
        )
        if catalog_entry.id != provider_id:
            raise AiDomainError("AI_PROVIDER_ID_IMMUTABLE", "Provider ID cannot be changed.", status_code=409)
        self._provider_catalog[provider_id] = catalog_entry
        self._provider_catalog_secrets[provider_id] = secret
        return catalog_entry

    async def delete_provider_catalog_entry(self, provider_id: str) -> None:
        if provider_id not in self._provider_catalog:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Provider not found.", status_code=404)
        del self._provider_catalog[provider_id]
        self._provider_catalog_secrets.pop(provider_id, None)

    async def get_default_provider_record(self) -> tuple[AiProviderCatalog, str | None] | None:
        for catalog_entry in await self.list_provider_catalog():
            encrypted_key = self._provider_catalog_secrets.get(catalog_entry.id)
            if catalog_entry.is_enabled and catalog_entry.is_default:
                return catalog_entry, encrypted_key
        return None

    async def get_provider_catalog_record(
        self,
        provider_id: str,
    ) -> tuple[AiProviderCatalog, str | None]:
        catalog_entry = self._provider_catalog.get(provider_id)
        if catalog_entry is None:
            raise AiDomainError(
                "AI_RESOURCE_NOT_FOUND",
                "Provider not found.",
                status_code=404,
            )
        return catalog_entry, self._provider_catalog_secrets.get(provider_id)

    async def list_provider_profiles(self, user_id: int) -> list[AiProviderProfile]:
        return [profile for owner, profile, _secret in self._profiles.values() if owner == user_id]

    async def save_provider_profile(
        self,
        user_id: int,
        value: AiProviderProfileInput,
        encrypted_key: str | None,
        key_hint: str | None,
    ) -> AiProviderProfile:
        profile_id = value.id or _id("profile")
        existing = self._profiles.get(profile_id)
        if existing is not None and existing[0] != user_id:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Provider profile not found.", status_code=404)
        if value.is_default:
            for key, (owner, profile, secret) in list(self._profiles.items()):
                if owner == user_id:
                    self._profiles[key] = (owner, profile.model_copy(update={"is_default": False}), secret)
        secret = encrypted_key if encrypted_key is not None else (existing[2] if existing else None)
        stamp = datetime.now(timezone.utc)
        if existing and "supports_images" not in value.model_fields_set:
            value = value.model_copy(update={"supports_images": existing[1].supports_images})
        profile = AiProviderProfile(
            id=profile_id,
            provider=value.provider,
            name=value.name,
            base_url=value.base_url,
            model=value.model,
            supports_images=value.supports_images,
            is_default=value.is_default,
            has_api_key=secret is not None,
            api_key_hint=key_hint or (existing[1].api_key_hint if existing else None),
            created_at=existing[1].created_at if existing else stamp,
            updated_at=stamp,
        )
        self._profiles[profile_id] = (user_id, profile, secret)
        return profile

    async def get_provider_profile_record(
        self,
        user_id: int,
        profile_id: str | None,
    ) -> tuple[AiProviderProfile, str | None] | None:
        if profile_id:
            found = self._profiles.get(profile_id)
            if found is None or found[0] != user_id:
                raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Provider profile not found.", status_code=404)
            return found[1], found[2]
        for owner, profile, secret in self._profiles.values():
            if owner == user_id and profile.is_default:
                return profile, secret
        return None

    async def list_personas(self, user_id: int) -> list[AiPersona]:
        personas = [persona for owner, persona in self._personas.values() if owner == user_id]
        return sorted(personas, key=lambda item: (item.updated_at, item.id), reverse=True)

    async def create_persona(self, user_id: int, value: AiPersonaInput) -> AiPersona:
        persona = AiPersona(id=_id("persona"), **value.model_dump())
        self._personas[persona.id] = (user_id, persona)
        return persona

    async def get_persona(self, user_id: int, persona_id: str) -> AiPersona:
        found = self._personas.get(persona_id)
        if found is None or found[0] != user_id:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Persona not found.", status_code=404)
        return found[1]

    async def update_persona(
        self,
        user_id: int,
        persona_id: str,
        value: AiPersonaInput,
    ) -> AiPersona:
        existing = await self.get_persona(user_id, persona_id)
        persona = AiPersona(
            id=persona_id,
            **value.model_dump(),
            created_at=existing.created_at,
            updated_at=datetime.now(timezone.utc),
        )
        self._personas[persona_id] = (user_id, persona)
        return persona

    async def delete_persona(self, user_id: int, persona_id: str) -> None:
        await self.get_persona(user_id, persona_id)
        del self._personas[persona_id]

    async def list_skills(self, user_id: int) -> list[AiSkill]:
        skills = [skill for owner, skill in self._skills.values() if owner == user_id]
        return sorted(skills, key=lambda item: (item.updated_at, item.id), reverse=True)

    async def create_skill(self, user_id: int, value: AiSkillInput) -> AiSkill:
        skill = AiSkill(id=_id("skill"), **value.model_dump())
        self._skills[skill.id] = (user_id, skill)
        return skill

    async def get_skill(self, user_id: int, skill_id: str) -> AiSkill:
        found = self._skills.get(skill_id)
        if found is None or found[0] != user_id:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Skill not found.", status_code=404)
        return found[1]

    async def get_skills(self, user_id: int, skill_ids: list[str]) -> list[AiSkill]:
        return [await self.get_skill(user_id, skill_id) for skill_id in skill_ids]

    async def update_skill(
        self,
        user_id: int,
        skill_id: str,
        value: AiSkillInput,
    ) -> AiSkill:
        existing = await self.get_skill(user_id, skill_id)
        skill = AiSkill(
            id=skill_id,
            **value.model_dump(),
            created_at=existing.created_at,
            updated_at=datetime.now(timezone.utc),
        )
        self._skills[skill_id] = (user_id, skill)
        return skill

    async def delete_skill(self, user_id: int, skill_id: str) -> None:
        await self.get_skill(user_id, skill_id)
        del self._skills[skill_id]

    async def edit_message(
        self, user_id: int, message_id: str, content: str, *, expected_revision=None, conversation_id=None,
    ) -> AiMessage:
        if expected_revision is not None:
            conversation_id = conversation_id or await self.get_message_conversation_id(user_id, message_id)
            require_history_revision(await self.history_revision(user_id, conversation_id), expected_revision)
        for owner, conversation in self._conversations.values():
            if owner != user_id:
                continue
            for index, message in enumerate(conversation.messages):
                if message.id != message_id:
                    continue
                if message.role != "user":
                    raise AiDomainError("AI_MESSAGE_NOT_EDITABLE", "Only user messages can be edited.", status_code=409)
                updated = message.model_copy(
                    update={
                        "blocks": [AiTextBlock(text=content.strip())],
                        "updated_at": datetime.now(timezone.utc),
                    }
                )
                for dropped in conversation.messages[index + 1:]:
                    self._files.pop(dropped.id, None)
                conversation.messages[index:] = [updated]
                conversation.updated_at = updated.updated_at
                conversation.history_revision = (conversation.history_revision or 0) + 1
                return updated
        raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Message not found.", status_code=404)


class MySqlAiRepository:
    """MySQL-backed AI workspace storage behind the application service boundary."""

    def __init__(self, db):
        self.db = db

    async def create_conversation(self, user_id: int, title: str, *, conversation_id: str | None = None) -> AiConversation:
        return await asyncio.to_thread(self._create_conversation, user_id, title, conversation_id)

    def _create_conversation(self, user_id: int, title: str, conversation_id: str | None = None) -> AiConversation:
        conversation = AiConversation(id=conversation_id or _id("conv"), title=title, history_revision=0, archived=False)
        self.db.execute(
            "INSERT INTO ai_conversations (id, user_id, title) VALUES (%s, %s, %s)",
            (conversation.id, user_id, title),
        )
        return conversation

    async def list_conversations(self, user_id: int, query: AiHistoryQuery | None = None) -> list[AiConversationSummary]:
        return await asyncio.to_thread(self._list_conversations, user_id, query)

    def _list_conversations(self, user_id: int, query: AiHistoryQuery | None = None) -> list[AiConversationSummary]:
        query = query or AiHistoryQuery()
        sql = (
            "SELECT id, title, created_at, updated_at, history_revision, is_archived AS archived "
            "FROM ai_conversations WHERE user_id = %s AND is_deleted = 0 AND is_archived = %s "
            "AND LEFT(id, 11) <> 'agent_conv_' "
        )
        params = [user_id, int(query.archived)]
        if needle := query.q.strip():
            escaped = needle.replace("!", "!!").replace("%", "!%").replace("_", "!_")
            sql += "AND title LIKE %s ESCAPE '!' "
            params.append(f"%{escaped}%")
        direction, op = ("ASC", ">") if query.order == "asc" else ("DESC", "<")
        if query.cursor_time is not None:
            cursor = query.cursor_time
            if cursor.tzinfo is not None:
                cursor = cursor.astimezone(timezone.utc).replace(tzinfo=None)
            sql += f"AND (updated_at {op} %s OR (updated_at = %s AND id {op} %s)) "
            params.extend((cursor, cursor, query.cursor_id))
        sql += f"ORDER BY updated_at {direction}, id {direction}"
        if query.limit is not None:
            sql += " LIMIT %s"
            params.append(query.limit)
        return [AiConversationSummary(**row) for row in self.db.fetch_all(sql, tuple(params))]

    async def manage_conversation(self, user_id: int, conversation_id: str, expected_revision: int,
                                  change: AiConversationChange | None) -> AiConversationSummary | None:
        return await asyncio.to_thread(self._manage_conversation, user_id, conversation_id, expected_revision, change)

    def _manage_conversation(self, user_id, conversation_id, expected_revision, change):
        require_ordinary_conversation(conversation_id)
        with self.db.unit_of_work() as uow:
            row = self._read_summary(uow, user_id, conversation_id, lock=True)
            require_history_revision(int(row["history_revision"]), expected_revision)
            if change is None:
                assignment, value = "is_deleted", 1
                uow.execute(
                    "DELETE a FROM ai_message_attachments a JOIN ai_messages m ON m.id=a.message_id "
                    "WHERE m.conversation_id=%s", (row["id"],),
                )
            elif change.title is not None:
                assignment, value = "title", change.title
            else:
                assignment, value = "is_archived", int(change.archived)
            uow.execute(
                f"UPDATE ai_conversations SET {assignment} = %s, history_revision = history_revision + 1, "
                "updated_at = CURRENT_TIMESTAMP(6) WHERE id = %s AND user_id = %s AND is_deleted = 0",
                (value, row["id"], user_id),
            )
            result = AiConversationSummary(**self._read_summary(uow, user_id, row["id"])) if change else None
            uow.commit()
            return result

    async def get_conversation(self, user_id: int, conversation_id: str) -> AiConversation:
        return await asyncio.to_thread(self._get_conversation, user_id, conversation_id)

    async def read_window(self, user_id: int, conversation_id: str, limit: int, before: int | None = None,
                          revision: int | None = None) -> AiConversation:
        return await asyncio.to_thread(self._get_conversation, user_id, conversation_id, limit, before, revision)

    @staticmethod
    def _read_summary(db, user_id: int, conversation_id: str, lock: bool = False) -> dict:
        require_ordinary_conversation(conversation_id)
        row = db.fetch_one(
            "SELECT id, title, created_at, updated_at, history_revision, is_archived AS archived FROM ai_conversations "
            "WHERE id = %s AND user_id = %s AND is_deleted = 0 "
            "AND LEFT(id, 11) <> 'agent_conv_'" + (" FOR UPDATE" if lock else ""),
            (conversation_id, user_id),
        )
        if not row:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Conversation not found.", status_code=404)
        require_ordinary_conversation(row["id"])
        return row

    def _get_conversation(self, user_id: int, conversation_id: str, limit: int | None = None,
                          before: int | None = None, revision: int | None = None) -> AiConversation:
        # Metadata, sequence range, blocks and feedback belong to one revision.
        with self.db.unit_of_work(isolation_level="REPEATABLE READ") as uow:
            row = self._read_summary(uow, user_id, conversation_id)
            require_history_revision(int(row["history_revision"]), revision)
            sql = (
                "SELECT m.id, m.conversation_id, m.role, m.blocks, m.sequence, m.status, "
                "UNIX_TIMESTAMP(m.created_at) AS created_at_seconds, m.updated_at, f.value AS feedback "
                "FROM ai_messages m LEFT JOIN ai_message_feedback f "
                "ON f.message_id = m.id AND f.user_id = %s WHERE m.conversation_id = %s "
            )
            params = [user_id, row["id"]]
            if before is not None:
                sql += "AND m.sequence < %s "
                params.append(before)
            sql += "ORDER BY m.sequence DESC"
            if limit is not None:
                sql += " LIMIT %s"
                params.append(limit + 1)
            rows = uow.fetch_all(sql, tuple(params))
            attachments.load_metadata(uow, rows)
        messages = []
        for message_row in reversed(rows):
            raw_blocks = message_row.pop("blocks")
            created_at_seconds = message_row.pop("created_at_seconds")
            if isinstance(raw_blocks, str):
                raw_blocks = json.loads(raw_blocks)
            messages.append(AiMessage(
                **message_row, created_at=datetime.fromtimestamp(float(created_at_seconds), tz=timezone.utc),
                blocks=BLOCKS_ADAPTER.validate_python(raw_blocks),
            ))
        conversation = AiConversation(**row, messages=messages)
        return _page(conversation, messages, limit) if limit is not None else conversation

    async def resolve_conversation_id(self, user_id: int, conversation_id: str) -> str:
        row = await asyncio.to_thread(
            self.db.fetch_one, "SELECT id FROM ai_conversations WHERE id = %s AND user_id = %s "
            "AND is_deleted = 0 AND LEFT(id, 11) <> 'agent_conv_'", (conversation_id, user_id),
        )
        if not row:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Conversation not found.", status_code=404)
        require_ordinary_conversation(row["id"])
        return str(row["id"])

    async def history_revision(self, user_id: int, conversation_id: str) -> int:
        row = await asyncio.to_thread(
            self.db.fetch_one,
            "SELECT history_revision FROM ai_conversations WHERE id = %s AND user_id = %s "
            "AND is_deleted = 0 AND LEFT(id, 11) <> 'agent_conv_'", (conversation_id, user_id),
        )
        if not row:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Conversation not found.", status_code=404)
        return int(row["history_revision"])

    async def replay_edit(self, reply_id: str, request_hash: str) -> list[AiContentBlock] | None:
        # One snapshot distinguishes a new key, an older message ID collision
        # and a receipt whose response has since been removed from history.
        row = await asyncio.to_thread(
            self.db.fetch_one,
            "SELECT r.request_hash, m.id, m.blocks FROM (SELECT %s AS id) k "
            "LEFT JOIN ai_edit_receipts r ON r.reply_id = k.id LEFT JOIN ai_messages m ON m.id = k.id",
            (reply_id,),
        )
        if row["request_hash"] is None and row["id"] is None:
            return None
        return _check_edit_receipt(row["request_hash"], request_hash, row["blocks"])

    async def complete_edit(
        self, user_id: int, parent_id: str, content: str, reply_id: str, blocks: list[AiContentBlock],
        *, expected_revision: int | None = None, request_hash: str | None = None, conversation_id: str | None = None,
    ) -> AiMessage:
        return await asyncio.to_thread(
            self._edit_message, user_id, parent_id, content, blocks, reply_id,
            expected_revision, request_hash, conversation_id,
        )

    async def resolve_message_id(self, user_id: int, message_id: str) -> str:
        row = await asyncio.to_thread(self._get_message_identity, user_id, message_id)
        return row["message_id"]

    async def edit_sequence(self, user_id: int, conversation_id: str, message_id: str) -> int:
        row = await asyncio.to_thread(self._get_message_identity, user_id, message_id)
        if row["conversation_id"] != conversation_id or row["role"] != "user":
            raise AiDomainError("AI_MESSAGE_NOT_EDITABLE", "Only user messages can be edited.", status_code=409)
        return int(row["sequence"])

    async def get_message_conversation_id(self, user_id: int, message_id: str) -> str:
        return await asyncio.to_thread(
            self._get_message_conversation_id,
            user_id,
            message_id,
        )

    def _get_message_conversation_id(self, user_id: int, message_id: str) -> str:
        return self._get_message_identity(user_id, message_id)["conversation_id"]

    def _get_message_identity(self, user_id: int, message_id: str):
        row = self.db.fetch_one(
            "SELECT c.id AS conversation_id, m.id AS message_id, m.role, m.sequence FROM ai_messages m "
            "JOIN ai_conversations c ON c.id = m.conversation_id "
            "WHERE m.id = %s AND c.user_id = %s AND c.is_deleted = 0 "
            "AND LEFT(c.id, 11) <> 'agent_conv_'",
            (message_id, user_id),
        )
        if not row:
            raise AiDomainError(
                "AI_RESOURCE_NOT_FOUND",
                "Message not found.",
                status_code=404,
            )
        require_ordinary_conversation(row["conversation_id"])
        return row

    async def append_message(
        self,
        user_id: int,
        conversation_id: str,
        role: str,
        blocks: list[AiContentBlock],
        status: str = "completed",
        *,
        expected_revision: int | None = None,
        message_id: str | None = None, request_hash: str | None = None,
        files: tuple[attachments.ChatFile, ...] = (), new_title: str | None = None,
    ) -> AiMessage:
        return await asyncio.to_thread(
            self._append_message,
            user_id,
            conversation_id,
            role,
            blocks,
            status, expected_revision=expected_revision, message_id=message_id, request_hash=request_hash,
            files=files, new_title=new_title,
        )

    async def message_files(self, user_id, message_id, ordinal=None):
        return await asyncio.to_thread(attachments.read_files, self.db, user_id, message_id, ordinal)

    def _append_message(
        self,
        user_id: int,
        conversation_id: str,
        role: str,
        blocks: list[AiContentBlock],
        status: str = "completed",
        *,
        expected_revision: int | None = None,
        message_id: str | None = None, request_hash: str | None = None,
        files: tuple[attachments.ChatFile, ...] = (), new_title: str | None = None,
    ) -> AiMessage:
        require_ordinary_conversation(conversation_id)
        # The conversation row is the serialization point for message sequence
        # allocation. Keeping ownership validation, MAX(sequence), insert, and
        # touch on one connection prevents concurrent runs from choosing the
        # same sequence and guarantees rollback if any write fails.
        with self.db.unit_of_work() as uow:
            if new_title is not None:
                uow.execute(
                    "INSERT INTO ai_conversations (id, user_id, title) VALUES (%s, %s, %s)",
                    (conversation_id, user_id, new_title),
                )
            owned = uow.fetch_one(
                "SELECT id, history_revision FROM ai_conversations "
                "WHERE id = %s AND user_id = %s AND is_deleted = 0 "
                "AND LEFT(id, 11) <> 'agent_conv_' FOR UPDATE",
                (conversation_id, user_id),
            )
            if not owned:
                raise AiDomainError(
                    "AI_RESOURCE_NOT_FOUND",
                    "Conversation not found.",
                    status_code=404,
                )
            require_ordinary_conversation(owned["id"])
            if expected_revision is not None:
                require_history_revision(int(owned["history_revision"]), expected_revision)
            row = uow.fetch_one(
                "SELECT COALESCE(MAX(sequence), 0) AS sequence "
                "FROM ai_messages WHERE conversation_id = %s",
                (conversation_id,),
            )
            sequence = int(row["sequence"] if row else 0) + 1
            if request_hash is not None:
                _insert_receipt(uow, message_id, request_hash)
            message = self._insert_message(uow, owned["id"], role, blocks, sequence, status, message_id)
            if files:
                attachments.save_files(uow, message.id, files)
                message.attachments = [item.info for item in files]
            uow.execute(
                "UPDATE ai_conversations SET history_revision = history_revision + 1, updated_at = CURRENT_TIMESTAMP(6) "
                "WHERE id = %s",
                (conversation_id,),
            )
            uow.commit()
        return message

    @staticmethod
    def _insert_message(uow, conversation_id, role, blocks, sequence, status="completed", message_id=None):
        message = AiMessage(
            id=message_id or _id("msg"),
            conversation_id=conversation_id,
            role=role,
            blocks=blocks,
            sequence=sequence,
            status=status,
        )
        uow.execute(
            "INSERT INTO ai_messages (id, conversation_id, role, blocks, sequence, status) "
            "VALUES (%s, %s, %s, %s, %s, %s)",
            (
                message.id,
                conversation_id,
                role,
                json.dumps(
                    [block.model_dump(mode="json") for block in blocks],
                    ensure_ascii=False,
                ),
                sequence,
                status,
            ),
        )
        return message

    async def set_feedback(self, user_id: int, message_id: str, value: str | None) -> None:
        await asyncio.to_thread(self._set_feedback, user_id, message_id, value)

    def _set_feedback(self, user_id: int, message_id: str, value: str | None) -> None:
        owned = self.db.fetch_one(
            "SELECT m.id FROM ai_messages m JOIN ai_conversations c ON c.id = m.conversation_id "
            "WHERE m.id = %s AND c.user_id = %s AND c.is_deleted = 0 "
            "AND LEFT(c.id, 11) <> 'agent_conv_'",
            (message_id, user_id),
        )
        if not owned:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Message not found.", status_code=404)
        if value is None:
            self.db.execute("DELETE FROM ai_message_feedback WHERE message_id = %s AND user_id = %s", (message_id, user_id))
            return
        self.db.execute(
            "INSERT INTO ai_message_feedback (message_id, user_id, value) VALUES (%s, %s, %s) "
            "ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = CURRENT_TIMESTAMP(6)",
            (message_id, user_id, value),
        )

    async def get_feedback(self, user_id: int, message_id: str) -> str | None:
        return await asyncio.to_thread(self._get_feedback, user_id, message_id)

    def _get_feedback(self, user_id: int, message_id: str) -> str | None:
        row = self.db.fetch_one(
            "SELECT f.value FROM ai_message_feedback f "
            "JOIN ai_messages m ON m.id = f.message_id "
            "JOIN ai_conversations c ON c.id = m.conversation_id "
            "WHERE f.message_id = %s AND f.user_id = %s AND c.user_id = %s "
            "AND c.is_deleted = 0 AND LEFT(c.id, 11) <> 'agent_conv_'",
            (message_id, user_id, user_id),
        )
        return row["value"] if row else None

    async def list_provider_catalog(self) -> list[AiProviderCatalog]:
        return await asyncio.to_thread(self._list_provider_catalog)

    def _read_catalog(self, method: str, sql: str, params=None):
        """Conservative read compatibility for pre-auth-mode/default catalogs."""
        import pymysql
        read = getattr(self.db, method)
        try:
            return read(sql) if params is None else read(sql, params)
        except pymysql.err.OperationalError as exc:
            if (not exc.args or exc.args[0] != 1054
                    or not any(name in str(exc.args[1]) for name in ("auth_mode", "is_default", "supports_images"))):
                raise
            columns = {row["Field"] for row in self.db.fetch_all("SHOW COLUMNS FROM ai_provider_catalog")}
            legacy_sql = sql
            if "supports_images" not in columns:
                legacy_sql = legacy_sql.replace("supports_images, ", "0 AS supports_images, ")
            if "auth_mode" not in columns:
                legacy_sql = legacy_sql.replace("default_model, auth_mode, ", "default_model, 'bearer' AS auth_mode, ")
            missing_default = "is_default" not in columns
            if missing_default:
                legacy_sql = legacy_sql.replace("is_enabled, is_default, ", "is_enabled, 0 AS is_default, ")
            default_lookup = missing_default and "WHERE is_enabled = 1 AND is_default = 1 LIMIT 1" in legacy_sql
            if default_lookup:
                legacy_sql = legacy_sql.replace("WHERE is_enabled = 1 AND is_default = 1 LIMIT 1",
                    "WHERE is_enabled = 1 ORDER BY sort_order ASC, id ASC LIMIT 2")
                rows = self.db.fetch_all(legacy_sql)
                if len(rows) > 1:
                    raise AiDomainError("AI_PROVIDER_NOT_CONFIGURED", "Legacy catalog has no unambiguous default model.", status_code=503)
                if rows:
                    rows[0]["is_default"] = True
                return rows[0] if rows else None
            result = read(legacy_sql) if params is None else read(legacy_sql, params)
            rows = result if method == "fetch_all" else [result] if result else []
            if missing_default and method == "fetch_all":
                enabled = [row for row in rows if row.get("is_enabled")]
                if len(enabled) == 1:
                    enabled[0]["is_default"] = True
            return result

    def _list_provider_catalog(self) -> list[AiProviderCatalog]:
        rows = self._read_catalog("fetch_all",
            "SELECT id, name, default_base_url, default_model, auth_mode, "
            "is_enabled, is_default, sort_order, supports_images, "
            "api_key_ciphertext IS NOT NULL AS has_api_key, api_key_hint, "
            "created_at, updated_at "
            "FROM ai_provider_catalog ORDER BY sort_order ASC, id ASC"
        )
        return [AiProviderCatalog(**row) for row in rows]

    async def get_default_provider_record(self) -> tuple[AiProviderCatalog, str | None] | None:
        return await asyncio.to_thread(self._get_default_provider_record)

    def _get_default_provider_record(self) -> tuple[AiProviderCatalog, str | None] | None:
        row = self._read_catalog("fetch_one",
            "SELECT id, name, default_base_url, default_model, auth_mode, "
            "is_enabled, is_default, sort_order, supports_images, "
            "api_key_ciphertext IS NOT NULL AS has_api_key, api_key_hint, "
            "created_at, updated_at, api_key_ciphertext "
            "FROM ai_provider_catalog "
            "WHERE is_enabled = 1 AND is_default = 1 LIMIT 1"
        )
        if not row:
            return None
        encrypted_key = row.pop("api_key_ciphertext")
        return AiProviderCatalog(**row), encrypted_key

    async def get_provider_catalog_record(
        self,
        provider_id: str,
    ) -> tuple[AiProviderCatalog, str | None]:
        return await asyncio.to_thread(
            self._get_provider_catalog_record,
            provider_id,
        )

    def _get_provider_catalog_record(
        self,
        provider_id: str,
    ) -> tuple[AiProviderCatalog, str | None]:
        row = self._read_catalog("fetch_one",
            "SELECT id, name, default_base_url, default_model, auth_mode, "
            "is_enabled, is_default, sort_order, supports_images, "
            "api_key_ciphertext IS NOT NULL AS has_api_key, api_key_hint, "
            "created_at, updated_at, api_key_ciphertext "
            "FROM ai_provider_catalog WHERE id = %s",
            (provider_id,),
        )
        if not row:
            raise AiDomainError(
                "AI_RESOURCE_NOT_FOUND",
                "Provider not found.",
                status_code=404,
            )
        encrypted_key = row.pop("api_key_ciphertext")
        return AiProviderCatalog(**row), encrypted_key

    async def create_provider_catalog_entry(
        self,
        value: AiProviderCatalogInput,
        encrypted_key: str | None = None,
        key_hint: str | None = None,
    ) -> AiProviderCatalog:
        return await asyncio.to_thread(
            self._create_provider_catalog_entry,
            value,
            encrypted_key,
            key_hint,
        )

    def _create_provider_catalog_entry(
        self,
        value: AiProviderCatalogInput,
        encrypted_key: str | None,
        key_hint: str | None,
    ) -> AiProviderCatalog:
        with self.db.unit_of_work() as uow:
            uow.fetch_all("SELECT id FROM ai_provider_catalog ORDER BY id FOR UPDATE")
            existing = uow.fetch_one(
                "SELECT id FROM ai_provider_catalog WHERE id = %s",
                (value.id,),
            )
            if existing:
                raise AiDomainError(
                    "AI_PROVIDER_ALREADY_EXISTS",
                    "Provider already exists.",
                    status_code=409,
                )
            if value.is_default:
                uow.execute(
                    "UPDATE ai_provider_catalog SET is_default = 0 "
                    "WHERE is_default = 1"
                )
            uow.execute(
                "INSERT INTO ai_provider_catalog "
                "(id, name, default_base_url, default_model, auth_mode, "
                "api_key_ciphertext, api_key_hint, is_enabled, is_default, sort_order, supports_images) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (
                    value.id,
                    value.name,
                    value.default_base_url,
                    value.default_model,
                    value.auth_mode,
                    encrypted_key,
                    key_hint,
                    value.is_enabled,
                    value.is_default,
                    value.sort_order,
                    value.supports_images,
                ),
            )
            uow.commit()
        return self._get_provider_catalog_entry(value.id)

    async def update_provider_catalog_entry(
        self,
        provider_id: str,
        value: AiProviderCatalogInput,
        encrypted_key: str | None = None,
        key_hint: str | None = None,
        replace_key: bool = False,
    ) -> AiProviderCatalog:
        return await asyncio.to_thread(
            self._update_provider_catalog_entry,
            provider_id,
            value,
            encrypted_key,
            key_hint,
            replace_key,
        )

    def _update_provider_catalog_entry(
        self,
        provider_id: str,
        value: AiProviderCatalogInput,
        encrypted_key: str | None,
        key_hint: str | None,
        replace_key: bool,
    ) -> AiProviderCatalog:
        if value.id != provider_id:
            raise AiDomainError("AI_PROVIDER_ID_IMMUTABLE", "Provider ID cannot be changed.", status_code=409)
        with self.db.unit_of_work() as uow:
            uow.fetch_all("SELECT id FROM ai_provider_catalog ORDER BY id FOR UPDATE")
            existing = uow.fetch_one(
                "SELECT id, is_default, supports_images FROM ai_provider_catalog WHERE id = %s",
                (provider_id,),
            )
            if not existing:
                raise AiDomainError(
                    "AI_RESOURCE_NOT_FOUND",
                    "Provider not found.",
                    status_code=404,
                )
            if existing.get("is_default") and not value.is_default:
                raise AiDomainError(
                    "AI_PROVIDER_DEFAULT_REQUIRED",
                    "Select another default provider before changing this one.",
                    status_code=409,
                )
            if value.is_default:
                uow.execute(
                    "UPDATE ai_provider_catalog SET is_default = 0 "
                    "WHERE is_default = 1 AND id <> %s",
                    (provider_id,),
                )
            credential_sql = ""
            credential_values: tuple[str | None, ...] = ()
            if replace_key:
                credential_sql = ", api_key_ciphertext = %s, api_key_hint = %s"
                credential_values = (encrypted_key, key_hint)
            uow.execute(
                "UPDATE ai_provider_catalog SET name = %s, default_base_url = %s, "
                "default_model = %s, auth_mode = %s, is_enabled = %s, "
                "is_default = %s, sort_order = %s, supports_images = %s"
                f"{credential_sql} WHERE id = %s",
                (
                    value.name,
                    value.default_base_url,
                    value.default_model,
                    value.auth_mode,
                    value.is_enabled,
                    value.is_default,
                    value.sort_order,
                    value.supports_images if "supports_images" in value.model_fields_set else existing.get("supports_images", False),
                    *credential_values,
                    provider_id,
                ),
            )
            uow.commit()
        return self._get_provider_catalog_entry(provider_id)

    async def delete_provider_catalog_entry(self, provider_id: str) -> None:
        await asyncio.to_thread(self._delete_provider_catalog_entry, provider_id)

    def _delete_provider_catalog_entry(self, provider_id: str) -> None:
        with self.db.unit_of_work() as uow:
            uow.fetch_all("SELECT id FROM ai_provider_catalog ORDER BY id FOR UPDATE")
            existing = uow.fetch_one(
                "SELECT id, is_default FROM ai_provider_catalog WHERE id = %s",
                (provider_id,),
            )
            if not existing:
                raise AiDomainError(
                    "AI_RESOURCE_NOT_FOUND",
                    "Provider not found.",
                    status_code=404,
                )
            if existing.get("is_default"):
                raise AiDomainError(
                    "AI_PROVIDER_DEFAULT_REQUIRED",
                    "Select another default provider before deleting this one.",
                    status_code=409,
                )
            uow.execute(
                "DELETE FROM ai_provider_catalog WHERE id = %s",
                (provider_id,),
            )
            uow.commit()

    def _get_provider_catalog_entry(self, provider_id: str) -> AiProviderCatalog:
        row = self.db.fetch_one(
            "SELECT id, name, default_base_url, default_model, auth_mode, "
            "is_enabled, is_default, sort_order, supports_images, "
            "api_key_ciphertext IS NOT NULL AS has_api_key, api_key_hint, "
            "created_at, updated_at "
            "FROM ai_provider_catalog WHERE id = %s",
            (provider_id,),
        )
        if not row:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Provider not found.", status_code=404)
        return AiProviderCatalog(**row)

    async def list_provider_profiles(self, user_id: int) -> list[AiProviderProfile]:
        return await asyncio.to_thread(self._list_provider_profiles, user_id)

    def _list_provider_profiles(self, user_id: int) -> list[AiProviderProfile]:
        rows = self.db.fetch_all(
            "SELECT id, provider, name, base_url, model, is_default, supports_images, "
            "api_key_ciphertext IS NOT NULL AS has_api_key, api_key_hint, created_at, updated_at "
            "FROM ai_provider_profiles WHERE user_id = %s ORDER BY is_default DESC, updated_at DESC",
            (user_id,),
        )
        return [AiProviderProfile(**row) for row in rows]

    async def save_provider_profile(
        self,
        user_id: int,
        value: AiProviderProfileInput,
        encrypted_key: str | None,
        key_hint: str | None,
    ) -> AiProviderProfile:
        return await asyncio.to_thread(
            self._save_provider_profile,
            user_id,
            value,
            encrypted_key,
            key_hint,
        )

    def _save_provider_profile(
        self,
        user_id: int,
        value: AiProviderProfileInput,
        encrypted_key: str | None,
        key_hint: str | None,
    ) -> AiProviderProfile:
        profile_id = value.id or _id("profile")
        with self.db.unit_of_work() as uow:
            # Serialize all profile writes for one owner on the stable users
            # row. Clearing the previous default and writing the new profile
            # must be one transaction, otherwise concurrent saves can leave
            # multiple rows marked as default.
            owner = uow.fetch_one(
                "SELECT id FROM users WHERE id = %s FOR UPDATE",
                (user_id,),
            )
            if not owner:
                raise AiDomainError(
                    "AI_RESOURCE_NOT_FOUND",
                    "User not found.",
                    status_code=404,
                )
            if value.id:
                existing = uow.fetch_one(
                    "SELECT id, supports_images FROM ai_provider_profiles "
                    "WHERE id = %s AND user_id = %s",
                    (profile_id, user_id),
                )
                if not existing:
                    raise AiDomainError(
                        "AI_RESOURCE_NOT_FOUND",
                        "Provider profile not found.",
                        status_code=404,
                    )
            if value.is_default:
                uow.execute(
                    "UPDATE ai_provider_profiles SET is_default = 0 "
                    "WHERE user_id = %s",
                    (user_id,),
                )
            uow.execute(
                "INSERT INTO ai_provider_profiles "
                "(id, user_id, provider, name, base_url, model, "
                "api_key_ciphertext, api_key_hint, is_default, supports_images) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) "
                "ON DUPLICATE KEY UPDATE provider = VALUES(provider), "
                "name = VALUES(name), base_url = VALUES(base_url), "
                "model = VALUES(model), "
                "api_key_ciphertext = COALESCE(VALUES(api_key_ciphertext), "
                "api_key_ciphertext), api_key_hint = COALESCE("
                "VALUES(api_key_hint), api_key_hint), "
                "is_default = VALUES(is_default), supports_images = VALUES(supports_images)",
                (
                    profile_id,
                    user_id,
                    value.provider,
                    value.name,
                    value.base_url,
                    value.model,
                    encrypted_key,
                    key_hint,
                    value.is_default,
                    value.supports_images if not value.id or "supports_images" in value.model_fields_set else existing.get("supports_images", False),
                ),
            )
            uow.commit()
        rows = self._list_provider_profiles(user_id)
        return next(profile for profile in rows if profile.id == profile_id)

    async def get_provider_profile_record(
        self,
        user_id: int,
        profile_id: str | None,
    ) -> tuple[AiProviderProfile, str | None] | None:
        return await asyncio.to_thread(
            self._get_provider_profile_record,
            user_id,
            profile_id,
        )

    def _get_provider_profile_record(
        self,
        user_id: int,
        profile_id: str | None,
    ) -> tuple[AiProviderProfile, str | None] | None:
        condition = "id = %s" if profile_id else "is_default = 1"
        params = (profile_id, user_id) if profile_id else (user_id,)
        row = self.db.fetch_one(
            "SELECT id, provider, name, base_url, model, is_default, supports_images, "
            "api_key_ciphertext, api_key_hint, created_at, updated_at "
            f"FROM ai_provider_profiles WHERE {condition} AND user_id = %s "
            "ORDER BY updated_at DESC LIMIT 1",
            params,
        )
        if not row:
            if profile_id:
                raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Provider profile not found.", status_code=404)
            return None
        encrypted = row.pop("api_key_ciphertext")
        profile = AiProviderProfile(
            **row,
            has_api_key=bool(encrypted),
        )
        return profile, encrypted

    async def list_personas(self, user_id: int) -> list[AiPersona]:
        return await asyncio.to_thread(self._list_personas, user_id)

    def _list_personas(self, user_id: int) -> list[AiPersona]:
        rows = self.db.fetch_all(
            "SELECT id, name, description, instructions, created_at, updated_at "
            "FROM ai_personas WHERE user_id = %s ORDER BY updated_at DESC, id DESC",
            (user_id,),
        )
        return [AiPersona(**row) for row in rows]

    async def create_persona(self, user_id: int, value: AiPersonaInput) -> AiPersona:
        return await asyncio.to_thread(self._create_persona, user_id, value)

    def _create_persona(self, user_id: int, value: AiPersonaInput) -> AiPersona:
        persona_id = _id("persona")
        self.db.execute(
            "INSERT INTO ai_personas (id, user_id, name, description, instructions) "
            "VALUES (%s, %s, %s, %s, %s)",
            (persona_id, user_id, value.name, value.description, value.instructions),
        )
        return self._get_persona(user_id, persona_id)

    async def get_persona(self, user_id: int, persona_id: str) -> AiPersona:
        return await asyncio.to_thread(self._get_persona, user_id, persona_id)

    def _get_persona(self, user_id: int, persona_id: str) -> AiPersona:
        row = self.db.fetch_one(
            "SELECT id, name, description, instructions, created_at, updated_at "
            "FROM ai_personas WHERE id = %s AND user_id = %s",
            (persona_id, user_id),
        )
        if not row:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Persona not found.", status_code=404)
        return AiPersona(**row)

    async def update_persona(
        self,
        user_id: int,
        persona_id: str,
        value: AiPersonaInput,
    ) -> AiPersona:
        return await asyncio.to_thread(
            self._update_persona,
            user_id,
            persona_id,
            value,
        )

    def _update_persona(
        self,
        user_id: int,
        persona_id: str,
        value: AiPersonaInput,
    ) -> AiPersona:
        self._get_persona(user_id, persona_id)
        self.db.execute(
            "UPDATE ai_personas SET name = %s, description = %s, instructions = %s "
            "WHERE id = %s AND user_id = %s",
            (value.name, value.description, value.instructions, persona_id, user_id),
        )
        return self._get_persona(user_id, persona_id)

    async def delete_persona(self, user_id: int, persona_id: str) -> None:
        await asyncio.to_thread(self._delete_persona, user_id, persona_id)

    def _delete_persona(self, user_id: int, persona_id: str) -> None:
        self._get_persona(user_id, persona_id)
        self.db.execute(
            "DELETE FROM ai_personas WHERE id = %s AND user_id = %s",
            (persona_id, user_id),
        )

    async def list_skills(self, user_id: int) -> list[AiSkill]:
        return await asyncio.to_thread(self._list_skills, user_id)

    def _list_skills(self, user_id: int) -> list[AiSkill]:
        rows = self.db.fetch_all(
            "SELECT id, name, description, kind, instructions, created_at, updated_at "
            "FROM ai_skills WHERE user_id = %s ORDER BY updated_at DESC, id DESC",
            (user_id,),
        )
        return [AiSkill(**row) for row in rows]

    async def create_skill(self, user_id: int, value: AiSkillInput) -> AiSkill:
        return await asyncio.to_thread(self._create_skill, user_id, value)

    def _create_skill(self, user_id: int, value: AiSkillInput) -> AiSkill:
        skill_id = _id("skill")
        self.db.execute(
            "INSERT INTO ai_skills (id, user_id, name, description, kind, instructions) "
            "VALUES (%s, %s, %s, %s, %s, %s)",
            (
                skill_id,
                user_id,
                value.name,
                value.description,
                value.kind,
                value.instructions,
            ),
        )
        return self._get_skill(user_id, skill_id)

    async def get_skill(self, user_id: int, skill_id: str) -> AiSkill:
        return await asyncio.to_thread(self._get_skill, user_id, skill_id)

    def _get_skill(self, user_id: int, skill_id: str) -> AiSkill:
        row = self.db.fetch_one(
            "SELECT id, name, description, kind, instructions, created_at, updated_at "
            "FROM ai_skills WHERE id = %s AND user_id = %s",
            (skill_id, user_id),
        )
        if not row:
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Skill not found.", status_code=404)
        return AiSkill(**row)

    async def get_skills(self, user_id: int, skill_ids: list[str]) -> list[AiSkill]:
        return await asyncio.to_thread(self._get_skills, user_id, skill_ids)

    def _get_skills(self, user_id: int, skill_ids: list[str]) -> list[AiSkill]:
        if not skill_ids:
            return []
        placeholders = ", ".join(["%s"] * len(skill_ids))
        rows = self.db.fetch_all(
            "SELECT id, name, description, kind, instructions, created_at, updated_at "
            f"FROM ai_skills WHERE user_id = %s AND id IN ({placeholders})",
            (user_id, *skill_ids),
        )
        by_id = {row["id"]: AiSkill(**row) for row in rows}
        if any(skill_id not in by_id for skill_id in skill_ids):
            raise AiDomainError("AI_RESOURCE_NOT_FOUND", "Skill not found.", status_code=404)
        return [by_id[skill_id] for skill_id in skill_ids]

    async def update_skill(
        self,
        user_id: int,
        skill_id: str,
        value: AiSkillInput,
    ) -> AiSkill:
        return await asyncio.to_thread(
            self._update_skill,
            user_id,
            skill_id,
            value,
        )

    def _update_skill(
        self,
        user_id: int,
        skill_id: str,
        value: AiSkillInput,
    ) -> AiSkill:
        self._get_skill(user_id, skill_id)
        self.db.execute(
            "UPDATE ai_skills SET name = %s, description = %s, kind = %s, instructions = %s "
            "WHERE id = %s AND user_id = %s",
            (
                value.name,
                value.description,
                value.kind,
                value.instructions,
                skill_id,
                user_id,
            ),
        )
        return self._get_skill(user_id, skill_id)

    async def delete_skill(self, user_id: int, skill_id: str) -> None:
        await asyncio.to_thread(self._delete_skill, user_id, skill_id)

    def _delete_skill(self, user_id: int, skill_id: str) -> None:
        self._get_skill(user_id, skill_id)
        self.db.execute(
            "DELETE FROM ai_skills WHERE id = %s AND user_id = %s",
            (skill_id, user_id),
        )

    async def edit_message(
        self, user_id: int, message_id: str, content: str, *, expected_revision=None, conversation_id=None,
    ) -> AiMessage:
        return await asyncio.to_thread(
            self._edit_message,
            user_id,
            message_id,
            content, expected_revision=expected_revision, conversation_id=conversation_id,
        )

    def _edit_message(
        self, user_id: int, message_id: str, content: str, reply_blocks=None, reply_id=None,
        expected_revision=None, request_hash=None, conversation_id=None,
    ) -> AiMessage:
        blocks = [AiTextBlock(text=content.strip())]
        conversation_id = conversation_id or self._get_message_conversation_id(user_id, message_id)
        with self.db.unit_of_work() as uow:
            # Use the same parent-row lock order as append_message so edit,
            # truncate, and append operations cannot interleave or deadlock by
            # acquiring the message and conversation rows in reverse order.
            owned = uow.fetch_one(
                "SELECT id, history_revision FROM ai_conversations "
                "WHERE id = %s AND user_id = %s AND is_deleted = 0 "
                "AND LEFT(id, 11) <> 'agent_conv_' FOR UPDATE",
                (conversation_id, user_id),
            )
            if not owned:
                raise AiDomainError(
                    "AI_RESOURCE_NOT_FOUND",
                    "Message not found.",
                    status_code=404,
                )
            require_ordinary_conversation(owned["id"])
            if expected_revision is not None:
                require_history_revision(int(owned["history_revision"]), expected_revision)
            if request_hash is not None:
                existing = uow.fetch_one("SELECT id FROM ai_messages WHERE id = %s", (reply_id,))
                if existing:
                    raise AiDomainError("AI_EDIT_ID_CONFLICT", "This reply ID is already in use.", status_code=409)
                _insert_receipt(uow, reply_id, request_hash)
            row = uow.fetch_one(
                "SELECT * FROM ai_messages "
                "WHERE id = %s AND conversation_id = %s FOR UPDATE",
                (message_id, conversation_id),
            )
            if not row:
                raise AiDomainError(
                    "AI_RESOURCE_NOT_FOUND",
                    "Message not found.",
                    status_code=404,
                )
            if row["role"] != "user":
                raise AiDomainError(
                    "AI_MESSAGE_NOT_EDITABLE",
                    "Only user messages can be edited.",
                    status_code=409,
                )
            uow.execute(
                "DELETE f FROM ai_message_feedback f "
                "INNER JOIN ai_messages m ON m.id = f.message_id "
                "WHERE m.conversation_id = %s AND m.sequence > %s",
                (row["conversation_id"], row["sequence"]),
            )
            uow.execute(
                "DELETE a FROM ai_message_attachments a JOIN ai_messages m ON m.id=a.message_id "
                "WHERE m.conversation_id=%s AND m.sequence>%s", (row["conversation_id"], row["sequence"]),
            )
            uow.execute(
                "DELETE FROM ai_messages WHERE conversation_id = %s AND sequence > %s",
                (row["conversation_id"], row["sequence"]),
            )
            uow.execute(
                "UPDATE ai_messages SET blocks = %s, updated_at = CURRENT_TIMESTAMP(6) "
                "WHERE id = %s",
                (
                    json.dumps(
                        [block.model_dump(mode="json") for block in blocks],
                        ensure_ascii=False,
                    ),
                    message_id,
                ),
            )
            reply = None
            if reply_blocks is None:
                attachments.load_metadata(uow, [row])
            if reply_blocks is not None:
                reply = self._insert_message(
                    uow, owned["id"], "assistant", reply_blocks, row["sequence"] + 1, message_id=reply_id,
                )
            uow.execute(
                "UPDATE ai_conversations SET history_revision = history_revision + 1, updated_at = CURRENT_TIMESTAMP(6) "
                "WHERE id = %s",
                (row["conversation_id"],),
            )
            uow.commit()
        if reply is not None:
            return reply
        return AiMessage(
            id=message_id,
            conversation_id=row["conversation_id"],
            role="user",
            blocks=blocks,
            attachments=row.get("attachments", []),
            sequence=row["sequence"],
            status=row["status"],
            created_at=row["created_at"],
            updated_at=datetime.now(timezone.utc),
        )
