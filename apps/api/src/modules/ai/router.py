from __future__ import annotations

from contextlib import aclosing

import asyncio
import hashlib
import os
import secrets
import re
from dataclasses import dataclass
from typing import Annotated
from urllib.parse import quote

from anyio import create_task_group
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, Security
from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from app_instance import app
from src.core.response import ApiResponse, ok
from src.core.security_schemes import access_token_cookie

from .cancellation import finish_before_cancel
from .errors import AiDomainError
from .schemas import (
    AiConversation,
    AiConversationSummary,
    AiConversationChange,
    AiHistoryQuery,
    AiFeedbackRequest,
    AiMessage,
    AiMessageEditRequest,
    AiPersona,
    AiPersonaInput,
    AiProviderDescriptor,
    AiProviderProfile,
    AiProviderProfileInput,
    AiRunRequest,
    AiSkill,
    AiSkillInput,
    AiStreamEvent,
    encode_sse_event,
)
from .run_receipts import turn_identity
from .service import AiService


router = APIRouter(prefix="/ai/v1", tags=["ai-v1"])


def get_ai_service() -> AiService:
    service = getattr(app, "ai_service", None)
    if service is None:
        raise HTTPException(status_code=503, detail="AI workspace service is not initialized")
    return service


def get_optional_ai_user_id(request: Request) -> int | None:
    token = request.cookies.get("access_token")
    auth = getattr(app, "auth", None)
    if not token or auth is None:
        return None
    try:
        user = auth.get_user_from_token(token, check_redis=True)
    except Exception:
        return None
    if not user:
        return None
    user_id = user.get("id") if isinstance(user, dict) else getattr(user, "id", None)
    return int(user_id) if user_id is not None else None


@dataclass(frozen=True)
class AiRateLimitDecision:
    limit: int
    remaining: int
    retry_after: int


def _bounded_rate_limit(name: str, default: int, *, minimum: int, maximum: int) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except (TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "AI_RATE_LIMIT_CONFIGURATION_INVALID",
                "message": "AI 请求限流配置无效。",
            },
        ) from exc
    if value < minimum or value > maximum:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "AI_RATE_LIMIT_CONFIGURATION_INVALID",
                "message": "AI 请求限流配置无效。",
            },
        )
    return value


def enforce_ai_run_rate_limit(
    request: Request,
    user_id: int | None,
) -> AiRateLimitDecision:
    """Atomically charge paid-run budgets after body validation."""
    window_seconds = _bounded_rate_limit(
        "AI_RUN_RATE_WINDOW_SECONDS",
        600,
        minimum=60,
        maximum=86_400,
    )
    if user_id is None:
        limit = _bounded_rate_limit(
            "AI_GUEST_RUN_RATE_LIMIT",
            20,
            minimum=1,
            maximum=1_000,
        )
        client_host = request.client.host if request.client else "unknown"
        principal = f"guest:{client_host}"
        daily_limit = _bounded_rate_limit(
            "AI_GUEST_DAILY_RUN_LIMIT",
            50,
            minimum=1,
            maximum=10_000,
        )
    else:
        limit = _bounded_rate_limit(
            "AI_AUTHENTICATED_RUN_RATE_LIMIT",
            60,
            minimum=1,
            maximum=10_000,
        )
        principal = f"user:{user_id}"
        daily_limit = _bounded_rate_limit(
            "AI_AUTHENTICATED_DAILY_RUN_LIMIT",
            300,
            minimum=1,
            maximum=100_000,
        )
    digest = hashlib.sha256(principal.encode("utf-8")).hexdigest()
    redis = getattr(app, "redis", None)
    if redis is None:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "AI_RATE_LIMIT_UNAVAILABLE",
                "message": "AI 请求限流服务暂不可用。",
            },
        )
    principal_key = f"ai:run_rate:{digest}"
    principal_daily_key = f"ai:run_daily:{digest}"
    global_limit = _bounded_rate_limit(
        "AI_GLOBAL_RUN_RATE_LIMIT",
        200,
        minimum=1,
        maximum=100_000,
    )
    daily_window_seconds = 86_400
    guest_global_daily_limit = _bounded_rate_limit(
        "AI_GUEST_GLOBAL_DAILY_RUN_LIMIT",
        500,
        minimum=1,
        maximum=1_000_000,
    )
    global_daily_limit = _bounded_rate_limit(
        "AI_GLOBAL_DAILY_RUN_LIMIT",
        2_000,
        minimum=1,
        maximum=10_000_000,
    )
    budgets = [
        (principal_key, limit, window_seconds),
        ("ai:run_rate:global", global_limit, window_seconds),
        (principal_daily_key, daily_limit, daily_window_seconds),
        ("ai:run_daily:global", global_daily_limit, daily_window_seconds),
    ]
    if user_id is None:
        budgets.append(
            (
                "ai:run_daily:guest_global",
                guest_global_daily_limit,
                daily_window_seconds,
            )
        )
    try:
        allowed, retry_after = redis.consume_multi_fixed_window(
            budgets
        )
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "AI_RATE_LIMIT_UNAVAILABLE",
                "message": "AI 请求限流服务暂不可用。",
            },
        ) from exc
    try:
        principal_count = int(redis.get(principal_key) or 0)
        global_count = int(redis.get("ai:run_rate:global") or 0)
        principal_daily_count = int(redis.get(principal_daily_key) or 0)
        global_daily_count = int(redis.get("ai:run_daily:global") or 0)
        guest_global_daily_count = int(
            redis.get("ai:run_daily:guest_global") or 0
        )
    except Exception:
        principal_count = limit if not allowed else 1
        global_count = global_limit if not allowed else 1
        principal_daily_count = daily_limit if not allowed else 1
        global_daily_count = global_daily_limit if not allowed else 1
        guest_global_daily_count = (
            guest_global_daily_limit if not allowed and user_id is None else 0
        )
    if not allowed:
        if principal_count >= limit:
            raise HTTPException(
                status_code=429,
                detail={
                    "code": "AI_RATE_LIMITED",
                    "message": "AI 请求过于频繁，请稍后再试。",
                    "retry_after": retry_after,
                },
                headers={"Retry-After": str(retry_after)},
            )
        if principal_daily_count >= daily_limit:
            raise HTTPException(
                status_code=429,
                detail={
                    "code": "AI_DAILY_RATE_LIMITED",
                    "message": "今日 AI 请求额度已用完，请稍后再试。",
                    "retry_after": retry_after,
                },
                headers={"Retry-After": str(retry_after)},
            )
        if (
            global_daily_count >= global_daily_limit
            or (
                user_id is None
                and guest_global_daily_count >= guest_global_daily_limit
            )
        ):
            raise HTTPException(
                status_code=503,
                detail={
                    "code": "AI_DAILY_BUDGET_EXHAUSTED",
                    "message": "今日 AI 公共额度已用完，请稍后再试。",
                    "retry_after": retry_after,
                },
                headers={"Retry-After": str(retry_after)},
            )
        raise HTTPException(
            status_code=503,
            detail={
                "code": "AI_GLOBAL_BUDGET_EXHAUSTED",
                "message": "AI 公共额度暂时繁忙，请稍后再试。",
                "retry_after": retry_after,
            },
            headers={"Retry-After": str(retry_after)},
        )

    remaining = max(0, limit - principal_count)
    return AiRateLimitDecision(limit, remaining, retry_after)


def acquire_ai_run_lease() -> tuple[object, str]:
    """Acquire concurrency only after FastAPI has validated the request body."""
    redis = getattr(app, "redis", None)
    if redis is None:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "AI_RATE_LIMIT_UNAVAILABLE",
                "message": "AI 请求限流服务暂不可用。",
            },
        )
    concurrency_limit = _bounded_rate_limit(
        "AI_GLOBAL_RUN_CONCURRENCY",
        8,
        minimum=1,
        maximum=1_000,
    )
    concurrency_ttl = _bounded_rate_limit(
        "AI_RUN_CONCURRENCY_TTL_SECONDS",
        240,
        # The provider has a 180-second hard deadline; retain capacity through
        # final persistence and cleanup instead of expiring mid-generation.
        minimum=240,
        maximum=900,
    )
    lease_id = secrets.token_urlsafe(24)
    try:
        acquired = redis.acquire_bounded_lease(
            name="ai:run_concurrency",
            member=lease_id,
            limit=concurrency_limit,
            ttl=concurrency_ttl,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "AI_RATE_LIMIT_UNAVAILABLE",
                "message": "AI 请求限流服务暂不可用。",
            },
        ) from exc
    if not acquired:
        raise HTTPException(
            status_code=429,
            detail={
                "code": "AI_CONCURRENCY_LIMITED",
                "message": "当前 AI 请求较多，请稍后再试。",
            },
            headers={"Retry-After": "5"},
        )
    return redis, lease_id


def acquire_conversation_lease(redis, key: str, member: str) -> None:
    # Hold the lock beyond the provider's 180-second deadline.
    ttl = _bounded_rate_limit("AI_RUN_CONCURRENCY_TTL_SECONDS", 240, minimum=240, maximum=900)
    try:
        acquired = redis.acquire_bounded_lease(name=key, member=member, limit=1, ttl=ttl)
    except Exception as exc:
        raise AiDomainError(
            "AI_CONVERSATION_LOCK_UNAVAILABLE",
            "The conversation is temporarily unavailable. Please try again.", status_code=503,
        ) from exc
    if not acquired:
        raise AiDomainError(
            "AI_CONVERSATION_BUSY", "This conversation already has a response in progress.", status_code=409,
        )


def release_conversation_lease(redis, key: str, member: str) -> None:
    try:
        redis.release_bounded_lease(name=key, member=member)
    except Exception:
        pass


def release_ai_run_leases(
    redis: object,
    lease_id: str,
    *,
    conversation_lease_name: str | None,
    conversation_lease_id: str,
    conversation_lease_acquired: bool,
) -> None:
    """Best-effort release of all leases in one cancellation-shielded DB-free stage."""
    if conversation_lease_acquired and conversation_lease_name is not None:
        release_conversation_lease(redis, conversation_lease_name, conversation_lease_id)
    try:
        redis.release_bounded_lease(
            name="ai:run_concurrency",
            member=lease_id,
        )
    except Exception:
        pass


async def _await_sync_cleanup(function, /, *args, **kwargs) -> None:
    """Finish a worker-thread cleanup before propagating task cancellation."""
    await finish_before_cancel(run_in_threadpool(function, *args, **kwargs))


class _RunResponse(StreamingResponse):
    """Close a generator suspended at yield when ASGI send fails or disconnects."""

    def __init__(self, *args, release, **kwargs):
        super().__init__(*args, **kwargs)
        self.release = release

    async def __call__(self, scope, receive, send):
        try:
            # A provider can be silent while computing. Detect an explicit stop
            # even on ASGI 2.4 servers, which otherwise notice only a failed send.
            send_failed = False
            async with create_task_group() as group:
                async def watch_disconnect():
                    await self.listen_for_disconnect(receive)
                    group.cancel_scope.cancel()

                group.start_soon(watch_disconnect)
                try:
                    await self.stream_response(send)
                except OSError:
                    send_failed = True
                finally:
                    group.cancel_scope.cancel()
            if send_failed:
                raise ClientDisconnect()
        finally:
            try:
                await finish_before_cancel(self.body_iterator.aclose())
            finally:
                await self.release()


def ai_conversation_lease_name(
    conversation_id: str,
    user_id: int | None,
    guest_session_id: str | None,
) -> str:
    """Return the same distributed lock key for every mutation of a chat."""
    principal = (
        f"user:{user_id}"
        if user_id is not None
        else f"guest:{guest_session_id or 'isolated'}"
    )
    digest = hashlib.sha256(
        f"{principal}\x00{conversation_id}".encode("utf-8")
    ).hexdigest()
    return f"ai:conversation_run:{digest}"


def require_ai_user_id(
    user_id: int | None = Depends(get_optional_ai_user_id),
    _documented_access_cookie: str | None = Security(access_token_cookie),
) -> int:
    if user_id is None:
        raise HTTPException(status_code=401, detail="Sign in to save AI workspace data")
    return user_id


def raise_http(error: AiDomainError) -> None:
    raise HTTPException(
        status_code=error.status_code,
        detail={"code": error.code, "message": error.message},
    ) from error


@router.get("/metaphysics/availability", response_model=ApiResponse[bool])
async def get_metaphysics_availability(response: Response, service: AiService = Depends(get_ai_service)):
    response.headers["Cache-Control"] = "no-store"
    return ok(data=await service.metaphysics_availability.check())


@router.get("/providers", response_model=ApiResponse[list[AiProviderDescriptor]])
async def list_providers(
    response: Response,
    user_id: int | None = Depends(get_optional_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    response.headers["Cache-Control"] = "no-store"
    response.headers["Vary"] = "Cookie"
    return ok(data=await service.list_providers(guest=user_id is None), msg="AI providers loaded")


@router.get("/provider-profiles", response_model=ApiResponse[list[AiProviderProfile]])
async def list_provider_profiles(
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    return ok(data=await service.list_provider_profiles(user_id), msg="Provider profiles loaded")


@router.post("/provider-profiles", response_model=ApiResponse[AiProviderProfile])
async def save_provider_profile(
    profile: AiProviderProfileInput,
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    try:
        saved = await service.save_provider_profile(user_id, profile)
    except AiDomainError as error:
        raise_http(error)
    return ok(data=saved, msg="Provider profile saved")


@router.get("/personas", response_model=ApiResponse[list[AiPersona]])
async def list_personas(
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    return ok(data=await service.list_personas(user_id), msg="Personas loaded")


@router.post("/personas", response_model=ApiResponse[AiPersona])
async def create_persona(
    body: AiPersonaInput,
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    return ok(
        data=await service.create_persona(user_id, body),
        msg="Persona created",
    )


@router.get("/personas/{persona_id}", response_model=ApiResponse[AiPersona])
async def get_persona(
    persona_id: str,
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    try:
        persona = await service.get_persona(user_id, persona_id)
    except AiDomainError as error:
        raise_http(error)
    return ok(data=persona, msg="Persona loaded")


@router.put("/personas/{persona_id}", response_model=ApiResponse[AiPersona])
async def update_persona(
    persona_id: str,
    body: AiPersonaInput,
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    try:
        persona = await service.update_persona(user_id, persona_id, body)
    except AiDomainError as error:
        raise_http(error)
    return ok(data=persona, msg="Persona updated")


@router.delete("/personas/{persona_id}", response_model=ApiResponse[None])
async def delete_persona(
    persona_id: str,
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    try:
        await service.delete_persona(user_id, persona_id)
    except AiDomainError as error:
        raise_http(error)
    return ok(data=None, msg="Persona deleted")


@router.get("/skills", response_model=ApiResponse[list[AiSkill]])
async def list_skills(
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    return ok(data=await service.list_skills(user_id), msg="Skills loaded")


@router.post("/skills", response_model=ApiResponse[AiSkill])
async def create_skill(
    body: AiSkillInput,
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    return ok(
        data=await service.create_skill(user_id, body),
        msg="Skill created",
    )


@router.get("/skills/{skill_id}", response_model=ApiResponse[AiSkill])
async def get_skill(
    skill_id: str,
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    try:
        skill = await service.get_skill(user_id, skill_id)
    except AiDomainError as error:
        raise_http(error)
    return ok(data=skill, msg="Skill loaded")


@router.put("/skills/{skill_id}", response_model=ApiResponse[AiSkill])
async def update_skill(
    skill_id: str,
    body: AiSkillInput,
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    try:
        skill = await service.update_skill(user_id, skill_id, body)
    except AiDomainError as error:
        raise_http(error)
    return ok(data=skill, msg="Skill updated")


@router.delete("/skills/{skill_id}", response_model=ApiResponse[None])
async def delete_skill(
    skill_id: str,
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    try:
        await service.delete_skill(user_id, skill_id)
    except AiDomainError as error:
        raise_http(error)
    return ok(data=None, msg="Skill deleted")


@router.get("/conversations", response_model=ApiResponse[list[AiConversationSummary]])
async def list_conversations(
    response: Response,
    query: Annotated[AiHistoryQuery, Query()],
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    response.headers["Cache-Control"] = "private, no-store"
    return ok(data=await service.list_conversations(user_id, query), msg="Conversations loaded")


@router.post("/conversations", response_model=ApiResponse[AiConversation])
async def create_conversation(
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    return ok(data=await service.create_conversation(user_id), msg="Conversation created")


@router.get("/conversations/{conversation_id}", response_model=ApiResponse[AiConversation])
async def get_conversation(
    conversation_id: str,
    response: Response,
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
    limit: Annotated[int | None, Query(ge=1, le=100)] = None,
    before: Annotated[int | None, Query(ge=1)] = None,
    revision: Annotated[int | None, Query(ge=0)] = None,
):
    if before is not None and (revision is None or limit is None):
        raise HTTPException(422, "Message pagination requires limit and revision")
    if revision is not None and limit is None:
        raise HTTPException(422, "A versioned window requires limit")
    try:
        canonical = await service.resolve_conversation_id(user_id, conversation_id)
        # Inspect the lease before the snapshot: if the writer finishes between
        # these reads, a redundant reload is safe. The reverse order can lose it.
        try:
            key = ai_conversation_lease_name(canonical, user_id, None)
            pending = await run_in_threadpool(app.redis.exist, key)
        except Exception:
            pending = True
        conversation = (
            await service.get_conversation(user_id, canonical) if limit is None
            else await service.read_window(user_id, canonical, limit, before, revision)
        )
    except AiDomainError as error:
        raise_http(error)
    response.headers["Cache-Control"] = "private, no-store"
    if pending:
        conversation = conversation.model_copy(update={"history_pending": True})
    return ok(data=conversation, msg="Conversation loaded")


async def _manage_conversation(service, user_id, conversation_id, expected_revision, change):
    async def under_lease():
        canonical = await service.resolve_conversation_id(user_id, conversation_id)
        key = ai_conversation_lease_name(canonical, user_id, None)
        redis = getattr(app, "redis", None)
        member = secrets.token_urlsafe(24)
        await run_in_threadpool(acquire_conversation_lease, redis, key, member)
        try:
            return await service.manage_conversation(user_id, canonical, expected_revision, change)
        finally:
            await _await_sync_cleanup(release_conversation_lease, redis, key, member)

    try:
        return await finish_before_cancel(under_lease())
    except AiDomainError as error:
        raise_http(error)


@router.patch("/conversations/{conversation_id}", response_model=ApiResponse[AiConversationSummary])
async def update_conversation(
    conversation_id: str, body: AiConversationChange,
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    updated = await _manage_conversation(service, user_id, conversation_id, body.expected_revision, body)
    return ok(data=updated, msg="Conversation updated")


@router.delete("/conversations/{conversation_id}", response_model=ApiResponse[None])
async def delete_conversation(
    conversation_id: str, expected_revision: Annotated[int, Query(ge=0)],
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    await _manage_conversation(service, user_id, conversation_id, expected_revision, None)
    return ok(data=None, msg="Conversation removed from history")


@router.get("/messages/{message_id}/attachments/{ordinal}", response_class=Response)
async def download_attachment(
    message_id: str, ordinal: int,
    user_id: int = Depends(require_ai_user_id), service: AiService = Depends(get_ai_service),
):
    headers = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
    try:
        item = await service.download_attachment(user_id, message_id, ordinal)
    except AiDomainError as error:
        raise HTTPException(error.status_code, detail=error.message, headers=headers) from error
    headers["Content-Disposition"] = "attachment; filename*=UTF-8''" + quote(item.info.filename, safe="")
    return Response(item.content, media_type="application/octet-stream", headers=headers)


@router.patch("/messages/{message_id}", response_model=ApiResponse[AiMessage])
async def edit_message(
    message_id: str,
    body: AiMessageEditRequest,
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    async def edit_under_lease():
        conversation_id = await service.get_message_conversation_id(user_id, message_id)
        revision = await service.history_revision(user_id, conversation_id)
        key = ai_conversation_lease_name(conversation_id, user_id, None)
        redis = getattr(app, "redis", None)
        member = secrets.token_urlsafe(24)
        await run_in_threadpool(acquire_conversation_lease, redis, key, member)
        try:
            return await service.edit_message(
                user_id, message_id, body.content, expected_revision=revision, conversation_id=conversation_id,
            )
        finally:
            await _await_sync_cleanup(release_conversation_lease, redis, key, member)

    # The database mutation may continue in a worker after the client disconnects.
    # The protected task owns the lease until that mutation actually returns.
    try:
        message = await finish_before_cancel(edit_under_lease())
    except AiDomainError as error:
        raise_http(error)
    return ok(data=message, msg="Message updated")


@router.put("/messages/{message_id}/feedback", response_model=ApiResponse[None])
async def set_message_feedback(
    message_id: str,
    body: AiFeedbackRequest,
    user_id: int = Depends(require_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    try:
        await service.set_feedback(user_id, message_id, body.value)
    except AiDomainError as error:
        raise_http(error)
    return ok(data=None, msg="Feedback saved")


@router.post(
    "/runs/stream",
    response_class=StreamingResponse,
    responses={
        200: {
            "description": "Versioned server-sent event stream",
            "content": {
                "text/event-stream": {
                    "schema": {"type": "string"},
                }
            },
        }
    },
)
async def stream_run(
    body: AiRunRequest,
    request: Request,
    user_id: int | None = Depends(get_optional_ai_user_id),
    service: AiService = Depends(get_ai_service),
):
    try:
        service.validate_run_request(user_id, body)
    except AiDomainError as error:
        raise_http(error)
    if user_id is not None and (body.client_reply_id or body.client_turn_id):
        try:
            replay = await service.replay_run(user_id, body)
        except AiDomainError as error:
            replay = [AiStreamEvent(event_id=f"evt_{secrets.token_hex(16)}", type="run.failed",
                                    conversation_id=body.conversation_id or "pending",
                                    message_id=body.client_reply_id or body.client_turn_id, sequence=0,
                                    data={"code": error.code, "message": error.message, "retryable": False})]
        except Exception as error:
            raise HTTPException(status_code=503, detail={"code": "AI_STORAGE_UNAVAILABLE",
                                                       "message": "The AI conversation could not be loaded."}) from error
        if replay:
            return StreamingResponse(iter(encode_sse_event(event) for event in replay),
                                     media_type="text/event-stream",
                                     headers={"Cache-Control": "private, no-store", "X-Accel-Buffering": "no"})
    prepared = {}
    if body.attachments:
        try:
            prepared["prepared_files"] = await service.prepare_uploads(user_id, body)
        except AiDomainError as error:
            raise_http(error)
    # Paid-run budgets and concurrency both live inside the endpoint because
    # dependencies may execute before FastAPI validates the request body.
    # Malformed requests therefore cannot consume provider capacity or quota.
    rate_limit = await run_in_threadpool(
        enforce_ai_run_rate_limit,
        request,
        user_id,
    )
    acquiring = asyncio.create_task(run_in_threadpool(acquire_ai_run_lease))
    try:
        redis, lease_id = await finish_before_cancel(acquiring)
    except asyncio.CancelledError:
        if not acquiring.cancelled() and acquiring.exception() is None:
            redis, member = acquiring.result()
            await _await_sync_cleanup(release_conversation_lease, redis, "ai:run_concurrency", member)
        raise
    guest_session_id: str | None = None
    if user_id is None:
        candidate = request.cookies.get("ai_guest_session", "")
        guest_session_id = (
            candidate
            if re.fullmatch(r"[A-Za-z0-9_-]{32,128}", candidate)
            else secrets.token_urlsafe(32)
        )

    conversation_lease_name = None
    conversation_lease_id = secrets.token_urlsafe(24)
    released = False

    async def release():
        nonlocal released
        if released:
            return
        released = True
        await _await_sync_cleanup(
            release_ai_run_leases, redis, lease_id,
            conversation_lease_name=conversation_lease_name,
            conversation_lease_id=conversation_lease_id,
            conversation_lease_acquired=conversation_lease_acquired,
        )

    conversation_lease_acquired = False
    def acquire_chat(key):
        nonlocal conversation_lease_acquired
        acquire_conversation_lease(redis, key, conversation_lease_id)
        conversation_lease_acquired = True

    async def events():
        nonlocal conversation_lease_name
        try:
            try:
                resolved_conversation_id = await service.resolve_run_conversation_id(
                    user_id,
                    body,
                )
                # Sample before acquiring the expiring Redis lease. A stalled
                # holder must never adopt a newer generation's DB revision.
                revision = (
                    await service.history_revision(user_id, resolved_conversation_id)
                    if user_id is not None and resolved_conversation_id is not None else 0
                )
            except AiDomainError as error:
                yield encode_sse_event(
                    AiStreamEvent(
                        event_id=f"evt_{secrets.token_hex(16)}",
                        type="run.failed",
                        conversation_id=body.conversation_id or "pending",
                        message_id=f"msg_{secrets.token_hex(16)}",
                        sequence=0,
                        data={
                            "code": error.code,
                            "message": error.message,
                            "retryable": False,
                        },
                    )
                )
                return
            except Exception:
                yield encode_sse_event(
                    AiStreamEvent(
                        event_id=f"evt_{secrets.token_hex(16)}",
                        type="run.failed",
                        conversation_id=body.conversation_id or "pending",
                        message_id=f"msg_{secrets.token_hex(16)}",
                        sequence=0,
                        data={
                            "code": "AI_STORAGE_UNAVAILABLE",
                            "message": "The AI conversation could not be loaded. Please try again.",
                            "retryable": True,
                        },
                    )
                )
                return
            effective_body = (
                body.model_copy(update={"conversation_id": resolved_conversation_id})
                if resolved_conversation_id != body.conversation_id
                else body
            )
            conversation_id = resolved_conversation_id
            new_conversation_id = None
            if conversation_id is None:
                prefix = "guest" if user_id is None else "conv"
                conversation_id = f"{prefix}_{secrets.token_hex(16)}"
                if user_id is not None and body.client_turn_id:
                    conversation_id = turn_identity("conv", user_id, body.client_turn_id)
                new_conversation_id = conversation_id
            conversation_lease_name = ai_conversation_lease_name(conversation_id, user_id, guest_session_id)
            try:
                await finish_before_cancel(run_in_threadpool(acquire_chat, conversation_lease_name))
            except AiDomainError as error:
                yield encode_sse_event(
                    AiStreamEvent(
                        event_id=f"evt_{secrets.token_hex(16)}", type="run.failed",
                        conversation_id=conversation_id, message_id=f"msg_{secrets.token_hex(16)}",
                        sequence=0, data={"code": error.code, "message": error.message, "retryable": True},
                    )
                )
                return
            async with aclosing(service.stream_run(
                user_id,
                effective_body,
                guest_session_id=guest_session_id,
                new_conversation_id=new_conversation_id, expected_revision=revision, **prepared,
            )) as run_events:
                async for event in run_events:
                    yield encode_sse_event(event)
        finally:
            await release()

    response = _RunResponse(
        events(), release=release,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
            "X-RateLimit-Limit": str(rate_limit.limit),
            "X-RateLimit-Remaining": str(rate_limit.remaining),
        },
    )
    if guest_session_id is not None:
        from src.routers.auth.auth import get_cookie_settings

        settings = get_cookie_settings(request)
        response.set_cookie(
            key="ai_guest_session",
            value=guest_session_id,
            max_age=60 * 60,
            httponly=True,
            secure=settings["secure"],
            samesite=settings["samesite"],
            path="/ai/v1",
        )
    return response
