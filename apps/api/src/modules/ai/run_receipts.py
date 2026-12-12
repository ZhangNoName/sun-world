"""Stable request identities and SSE replay for persisted chat turns."""
import hashlib
import json
from dataclasses import dataclass
from uuid import uuid4

from .schemas import AiCustomBlock, AiRunRequest, AiStreamEvent


def turn_identity(prefix: str, user_id: int, turn_id: str) -> str:
    digest = hashlib.sha256(f"{prefix}:{user_id}:{turn_id}".encode()).hexdigest()
    return prefix + "_" + digest[:32]


@dataclass(frozen=True)
class RunReceipt:
    conversation_id: str
    parent_id: str
    reply_id: str
    request_hash: str

    @classmethod
    def for_request(cls, user_id: int, request: AiRunRequest, conversation_id: str, parent_id: str):
        reply_id = request.client_reply_id or request.client_turn_id
        intent = request.model_dump(
            exclude={"client_reply_id", "expected_history_revision", "attachments"}, exclude_defaults=True,
        )
        if request.attachments:
            intent["attachments"] = [
                (item.filename, hashlib.sha256(item.data_base64.encode()).hexdigest())
                for item in request.attachments
            ]
        intent.update(user_id=user_id, conversation_id=conversation_id, parent_message_id=parent_id)
        encoded = json.dumps(intent, sort_keys=True, separators=(",", ":")).encode()
        return cls(conversation_id, parent_id, reply_id, hashlib.sha256(encoded).hexdigest())

    def replay_events(self, blocks):
        data = {"blocks": [], "replayed": True}
        for block in blocks:
            if isinstance(block, AiCustomBlock) and block.name == "sun-world.reasoning-summary":
                data["reasoning_summary"] = block.payload
            else:
                data["blocks"].append(block.model_dump(mode="json"))
        return [
            AiStreamEvent(event_id="evt_" + uuid4().hex, type=kind, sequence=sequence,
                          conversation_id=self.conversation_id, message_id=self.reply_id, data=payload)
            for sequence, (kind, payload) in enumerate((
                ("run.started", {"user_message_id": self.parent_id, "replayed": True}),
                ("message.completed", data),
            ))
        ]
