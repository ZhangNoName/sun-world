import { useCallback, useEffect, useRef, useState } from 'react'
import type { AiStreamEvent } from '@sun-world/contracts'
import type {
  AiHistoryControls,
  AiUiMessage,
  AiRunState,
} from '@sun-world/ai-ui'
import {
  AiComposerSubmitError,
  type AiComposerSubmitPayload,
} from '@sun-world/ai-composer'
import { useAuthStore } from '@/store/auth'
import {
  buildAiCommandPrompt,
  canSubmitWithoutModel,
  metaphysicsError,
} from '../composer-commands'
import { useMetaphysicsAvailability } from './useMetaphysicsAvailability'
import {
  acknowledgedTurn,
  applyAssistantEvent,
  firstText,
  localId,
  isLocalId,
  runIdentity,
  stringValue,
} from './chatMessages'
import { GUEST_PROVIDER_ID, useAiWorkspaceData } from './useAiWorkspaceData'
import { useAiFeedback } from './useAiFeedback'
import { exportConversation } from '../exportConversation'
import { attachmentMode, encodeFiles, pendingFiles } from '../attachments'
import { useAiConversations } from './useAiConversations'

import {
  createAiPersona,
  createAiSkill,
  deleteAiPersona,
  deleteAiSkill,
  fetchAiPersonas,
  fetchAiSkills,
  streamAiRun,
  updateAiFeedback,
  updateAiPersona,
  updateAiSkill,
  type AiPersona,
  type AiPersonaPayload,
  type AiRunPayload,
  type AiSkill,
  type AiSkillPayload,
} from '../api'

export const MAX_SELECTED_AI_SKILLS = 8

export type AiCapabilityStatus = 'guest' | 'loading' | 'ready' | 'error'
export type AiPersonaDraft = AiPersonaPayload & { id?: string }
export type AiSkillDraft = AiSkillPayload & { id?: string }

export type AiReasoningEffort = NonNullable<AiRunPayload['reasoning_effort']>

export function useAiChat() {
  const metaphysics = useMetaphysicsAvailability()
  const user = useAuthStore((state) => state.user)
  const userId = user?.id ?? null
  const {
    lifecycle,
    revisions,
    conversations,
    activeConversationId,
    messages,
    runState,
    setRunState,
    startConversation,
    selectConversation,
    syncHistory,
    appendTurn,
    noteTurn,
    adoptConversation,
    addHistory,
    cancelOlder,
    olderControls,
    manage,
    managing,
    revisionFor,
    canManage,
    updateMessage,
    updateMessages,
  } = useAiConversations(userId)
  const [reasoningEffort, setReasoningEffort] =
    useState<AiReasoningEffort>('medium')
  const { historyList, ...workspace } = useAiWorkspaceData(
    userId,
    lifecycle,
    addHistory
  )
  const refreshList = historyList.refresh
  const { providers, providerProfiles } = workspace
  const [personas, setPersonas] = useState<AiPersona[]>([])
  const [skills, setSkills] = useState<AiSkill[]>([])
  const [selectedPersonaId, setSelectedPersonaId] = useState<string | null>(
    null
  )
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>([])
  const [capabilityStatus, setCapabilityStatus] =
    useState<AiCapabilityStatus>('guest')
  const [capabilityError, setCapabilityError] = useState<string | null>(null)
  const capabilityGeneration = useRef(0)
  const refreshCapabilities = useCallback(async () => {
    if (!userId) return
    const generation = ++capabilityGeneration.current
    setCapabilityStatus('loading')
    setCapabilityError(null)
    try {
      const [personaItems, skillItems] = await Promise.all([
        fetchAiPersonas(),
        fetchAiSkills(),
      ])
      if (capabilityGeneration.current !== generation) return
      const nextPersonas = personaItems ?? []
      const nextSkills = skillItems ?? []
      setPersonas(nextPersonas)
      setSkills(nextSkills)
      setSelectedPersonaId((current) =>
        current && nextPersonas.some((item) => item.id === current)
          ? current
          : null
      )
      setSelectedSkillIds((current) =>
        current.filter((id) => nextSkills.some((item) => item.id === id))
      )
      setCapabilityStatus('ready')
    } catch (error) {
      if (capabilityGeneration.current !== generation) return
      setCapabilityStatus('error')
      setCapabilityError(errorMessage(error))
    }
  }, [userId])

  useEffect(() => {
    ++capabilityGeneration.current
    setPersonas([])
    setSkills([])
    setSelectedPersonaId(null)
    setSelectedSkillIds([])
    setCapabilityError(null)
    if (!userId) {
      setCapabilityStatus('guest')
      return
    }
    void refreshCapabilities()
    return () => {
      ++capabilityGeneration.current
    }
  }, [refreshCapabilities, userId])

  const lastAttempt = useRef<{
    workspace: number
    history: number
    conversationId: string
    userMessageId: string
    assistantMessageId: string
    modelId?: string
    payload: AiRunPayload
  } | null>(null)

  const sendTextMessage = useCallback(
    async (
      raw: string,
      options?: {
        reuseUser?: boolean
        parentMessageId?: string
        previousMessages?: AiUiMessage[]
        retryPayload?: AiRunPayload
        attachments?: AiRunPayload['attachments']
        fileDraft?: AiComposerSubmitPayload
        modelId?: string
      }
    ) => {
      const text = raw.trim()
      if (!text || lifecycle.controller) return
      if (lifecycle.managing === activeConversationId)
        throw new AiComposerSubmitError('正在更新会话，请稍后再试。')
      cancelOlder()
      lifecycle.readback?.abort()
      const history = ++lifecycle.history
      const generation = lifecycle.workspace
      const conversationId = activeConversationId
      const userMessageId = options?.parentMessageId ?? localId('user')
      const assistantMessageId = localId('assistant')
      const userMessage: AiUiMessage = {
        id: userMessageId,
        renderKey: userMessageId,
        conversationId,
        role: 'user',
        ...pendingFiles(
          options?.attachments ?? options?.retryPayload?.attachments
        ),
        blocks: [{ type: 'text', text, format: 'markdown' }],
        status: 'completed',
        createdAt: new Date().toISOString(),
      }
      const assistantMessage: AiUiMessage = {
        id: assistantMessageId,
        renderKey: assistantMessageId,
        conversationId,
        role: 'assistant',
        blocks: [],
        status: 'streaming',
      }
      appendTurn(
        conversationId,
        options?.reuseUser ? null : userMessage,
        assistantMessage,
        text
      )
      setRunState({ status: 'running', messageId: assistantMessageId })
      const requestController = new AbortController()
      lifecycle.controller = requestController
      let failed = false
      let terminal = false
      let resolvedConversationId = conversationId
      const identity = runIdentity(
        userId,
        conversationId,
        options?.parentMessageId
      )
      let operationId =
        options?.retryPayload?.client_reply_id ??
        options?.retryPayload?.client_turn_id ??
        undefined
      if (!operationId && userId !== null) {
        const bytes = crypto.getRandomValues(new Uint8Array(16))
        operationId =
          'msg_' +
          Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
            ''
          )
      }
      let pendingReplyId = operationId
      let mayRetry = true
      let previousMessages = options?.previousMessages
      const restoreUnacceptedEdit = (uncertain: boolean) => {
        if (previousMessages) {
          const original = previousMessages
          updateMessages(resolvedConversationId, () => original)
          previousMessages = undefined
          // A disconnect may lose the completion event after the server commits.
          // Reconcile the current workspace only; a new run owns its own snapshot.
          if (
            uncertain &&
            lifecycle.history === history &&
            lifecycle.workspace === generation &&
            userId !== null &&
            !isLocalId(resolvedConversationId)
          ) {
            void syncHistory(resolvedConversationId, {
              replyId: pendingReplyId,
              mayRetry,
            })
          }
        }
      }
      const isCurrentRun = () =>
        lifecycle.workspace === generation &&
        lifecycle.controller === requestController
      let accepted = false
      const reportError = (error: Extract<AiRunState, { status: 'error' }>) => {
        setRunState(
          !accepted && error.retryable && options?.fileDraft
            ? { ...error, retryDraft: options.fileDraft }
            : error
        )
      }
      const handleAbort = () => {
        if (!isCurrentRun()) return
        if (!terminal) {
          updateMessage(
            resolvedConversationId,
            assistantMessageId,
            (message) => ({
              ...message,
              status: 'interrupted',
            })
          )
        }
        restoreUnacceptedEdit(true)
        lifecycle.controller = null
        if (!terminal && !accepted && options?.fileDraft) {
          // The server may already have committed this turn. Keep its receipt
          // so retry can resume without appending a duplicate question.
          reportError({
            status: 'error',
            message: '已停止，尚未确认附件是否送达。可重试原请求。',
            retryable: true,
          })
        } else if (!failed) setRunState({ status: 'idle' })
      }
      requestController.signal.addEventListener('abort', handleAbort, {
        once: true,
      })
      const previous = lastAttempt.current
      const modelId =
        options?.modelId ??
        (previous?.workspace === generation &&
        previous.conversationId === conversationId
          ? previous.modelId
          : undefined)
      const selectedProfileId =
        modelId !== undefined
          ? providerProfileId(modelId)
          : (providerProfiles.find((profile) => profile.isDefault)?.id ?? null)
      const selectedModelId =
        modelId !== undefined
          ? publicModelId(modelId)
          : (providers.find((provider) => provider.isDefault)?.id ??
            providers[0]?.id ??
            null)

      const attempt = {
        workspace: generation,
        history,
        conversationId,
        userMessageId,
        assistantMessageId,
        modelId,
        payload: {
          ...(options?.retryPayload ?? {
            message: text,
            ...(options?.attachments?.length && {
              attachments: options.attachments,
            }),
            ...identity,
            ...(identity.parent_message_id &&
              revisions.has(conversationId) && {
                expected_history_revision: revisions.get(conversationId),
              }),
            ...(operationId &&
              (identity.parent_message_id
                ? { client_reply_id: operationId }
                : { client_turn_id: operationId })),
            provider_profile_id: userId ? selectedProfileId : null,
            model_id:
              !selectedProfileId &&
              (userId || selectedModelId === GUEST_PROVIDER_ID)
                ? selectedModelId
                : null,
            persona_id: userId ? selectedPersonaId : null,
            skill_ids: userId ? selectedSkillIds : [],
            ...(!userId && { reasoning_effort: reasoningEffort }),
          }),
        },
      }
      lastAttempt.current = attempt
      let rejected = false
      let fileRejection = ''
      let missedHistory = false
      const handleEvent = (event: AiStreamEvent) => {
        if (!isCurrentRun() || requestController.signal.aborted || terminal)
          return
        const revision = event.data.history_revision
        if (userId !== null && typeof revision === 'number') {
          const acknowledgesUser =
            event.type === 'run.started' ||
            (event.type === 'run.failed' &&
              typeof event.data.user_message_id === 'string')
          if (acknowledgesUser && !isLocalId(conversationId)) {
            const visible = revisions.get(conversationId)
            const base = attempt.payload.parent_message_id
              ? revision
              : revision - 1
            missedHistory = visible === undefined || visible !== base
          }
          // A newly appended turn can follow a write this tab never displayed.
          // Only a full snapshot may advance the visible version in that case.
          if (!missedHistory) revisions.set(event.conversation_id, revision)
          if (
            event.type === 'run.started' &&
            attempt.payload.parent_message_id &&
            attempt.payload.expected_history_revision == null
          )
            attempt.payload.expected_history_revision = revision
        }
        const acknowledged = acknowledgedTurn(userId, event)
        if (acknowledged) {
          if (!accepted && userMessage.filesPending)
            noteTurn(resolvedConversationId, text)
          accepted = true
          if (
            event.data.edit_pending === true ||
            event.data.replayed === true
          ) {
            pendingReplyId = event.message_id
            mayRetry = true
          } else previousMessages = undefined
          const { conversationId: nextId, userMessageId: savedId } =
            acknowledged
          attempt.conversationId = nextId
          if (savedId) {
            attempt.userMessageId = savedId
            if (!attempt.payload.client_turn_id)
              attempt.payload = {
                ...attempt.payload,
                conversation_id: nextId,
                parent_message_id: savedId,
              }
          }
          if (nextId !== resolvedConversationId) {
            adoptConversation(resolvedConversationId, nextId)
            resolvedConversationId = nextId
          }
          if (savedId)
            updateMessage(resolvedConversationId, userMessageId, (message) => ({
              ...message,
              id: savedId,
              filesPending: false,
            }))
        }
        updateMessage(resolvedConversationId, assistantMessageId, (message) =>
          applyAssistantEvent(message, event)
        )
        if (event.type === 'message.completed') {
          delete attempt.payload.attachments
          terminal = true
          previousMessages = undefined
          if (missedHistory || event.data.replayed === true)
            void syncHistory(resolvedConversationId)
        }
        if (event.type === 'run.failed') {
          const changed = event.data.code === 'AI_CONVERSATION_CHANGED'
          if ((changed || missedHistory) && !previousMessages)
            void syncHistory(resolvedConversationId)
          rejected = !changed && event.data.code !== 'AI_STORAGE_UNAVAILABLE'
          mayRetry = !changed && event.data.retryable === true
          terminal = true
          failed = true
          const code = stringValue(event.data.code)
          const message =
            stringValue(event.data.message) || '生成失败，请稍后重试。'
          if (!accepted && options?.fileDraft && !mayRetry)
            fileRejection = message
          reportError({
            status: 'error',
            code,
            message,
            retryable: mayRetry,
          })
        }
      }

      try {
        await streamAiRun(attempt.payload, {
          signal: requestController.signal,
          onEvent: handleEvent,
          allowLegacyFallback: !options?.retryPayload,
          onLegacyEdit: () => {
            // A legacy API cannot deduplicate a send whose response was lost.
            delete attempt.payload.client_turn_id
            delete attempt.payload.client_reply_id
            pendingReplyId = undefined
            mayRetry = false
          },
          onProtocolError: (error) => {
            if (!isCurrentRun() || requestController.signal.aborted || terminal)
              return
            failed = true
            terminal = true
            updateMessage(
              resolvedConversationId,
              assistantMessageId,
              (message) => ({
                ...message,
                status: 'failed',
              })
            )
            reportError({
              status: 'error',
              code: 'AI_PROTOCOL_UNSUPPORTED',
              message: error.message,
              retryable: mayRetry,
            })
            requestController.abort()
          },
        })
        if (!isCurrentRun()) return
        if (!terminal && !requestController.signal.aborted) {
          failed = true
          updateMessage(
            resolvedConversationId,
            assistantMessageId,
            (message) => ({
              ...message,
              status: 'interrupted',
            })
          )
          reportError({
            status: 'error',
            code: 'AI_STREAM_INTERRUPTED',
            message: '连接提前结束，已保留收到的内容。',
            retryable: mayRetry,
          })
        }
      } catch (error) {
        if (!isCurrentRun() || terminal) return
        if (requestController.signal.aborted) {
          updateMessage(
            resolvedConversationId,
            assistantMessageId,
            (message) => ({
              ...message,
              status: 'interrupted',
            })
          )
        } else {
          const status = (error as { status?: number } | null)?.status
          if (
            options?.fileDraft &&
            !accepted &&
            status &&
            status >= 400 &&
            status < 500
          ) {
            fileRejection = errorMessage(error)
          }
          failed = true
          updateMessage(
            resolvedConversationId,
            assistantMessageId,
            (message) => ({
              ...message,
              status: 'failed',
            })
          )
          reportError({
            status: 'error',
            message: errorMessage(error),
            retryable: mayRetry,
          })
        }
      } finally {
        requestController.signal.removeEventListener('abort', handleAbort)
        if (isCurrentRun()) {
          restoreUnacceptedEdit(!rejected)
          if (!failed) setRunState({ status: 'idle' })
          if (userId && revisions.has(resolvedConversationId)) refreshList()
          lifecycle.controller = null
        }
      }
      if (
        fileRejection &&
        lifecycle.workspace === generation &&
        lifecycle.history === history
      ) {
        updateMessages(conversationId, (items) =>
          items.filter(
            (item) =>
              item.id !== userMessageId && item.id !== assistantMessageId
          )
        )
        lastAttempt.current = null
        setRunState({ status: 'idle' })
        throw new AiComposerSubmitError(fileRejection)
      }
    },
    [
      activeConversationId,
      lifecycle,
      appendTurn,
      noteTurn,
      cancelOlder,
      refreshList,
      adoptConversation,
      setRunState,
      providerProfiles,
      providers,
      revisions,
      syncHistory,
      reasoningEffort,
      selectedPersonaId,
      selectedSkillIds,
      updateMessage,
      updateMessages,
      userId,
    ]
  )

  const encoding = useRef(0)
  const sendMessage = useCallback(
    async (payload: AiComposerSubmitPayload) => {
      const prompt = buildAiCommandPrompt(payload.markdown, payload.commandId)
      const error = metaphysicsError(metaphysics, prompt)
      if (error) throw new AiComposerSubmitError(error)
      if (!payload.files.length)
        return sendTextMessage(prompt, { modelId: payload.modelId })
      if (!userId || canSubmitWithoutModel(prompt))
        throw new AiComposerSubmitError('附件仅用于登录后的普通对话。')
      const { workspace, history } = lifecycle
      const task = ++encoding.current
      const files = await encodeFiles(
        payload.files,
        attachmentMode(payload.modelId, providers, providerProfiles)
      )
      if (task !== encoding.current)
        throw new AiComposerSubmitError('已停止，附件尚未发送。')
      if (
        lifecycle.controller ||
        lifecycle.workspace !== workspace ||
        lifecycle.history !== history
      )
        throw new AiComposerSubmitError('会话已切换，附件尚未发送。')
      await sendTextMessage(prompt, {
        modelId: payload.modelId,
        attachments: files,
        fileDraft: payload,
      })
    },
    [
      sendTextMessage,
      metaphysics,
      userId,
      providers,
      providerProfiles,
      lifecycle,
    ]
  )

  const stop = useCallback(() => {
    ++encoding.current
    lifecycle.controller?.abort()
  }, [lifecycle])

  const editMessage = useCallback(
    async (
      messageId: string,
      content: string,
      modelId?: string,
      retryPayload?: AiRunPayload
    ) => {
      if (
        lifecycle.controller ||
        lifecycle.managing === activeConversationId ||
        !content.trim()
      )
        return
      const index = messages.findIndex((message) => message.id === messageId)
      if (
        index < 0 ||
        messages[index].role !== 'user' ||
        messages[index].filesPending
      )
        return
      const error =
        metaphysicsError(metaphysics, content) ?? modelError(modelId, content)
      if (error) {
        setRunState({ status: 'error', message: error })
        return
      }
      updateMessages(activeConversationId, (current) =>
        current.slice(0, index + 1).map((message) =>
          message.id === messageId
            ? {
                ...message,
                blocks: [{ type: 'text', text: content, format: 'markdown' }],
              }
            : message
        )
      )
      await sendTextMessage(content, {
        reuseUser: true,
        parentMessageId: messageId,
        previousMessages: messages,
        modelId,
        retryPayload,
      })
    },
    [
      activeConversationId,
      messages,
      sendTextMessage,
      metaphysics,
      lifecycle,
      updateMessages,
      setRunState,
    ]
  )

  const regenerate = useCallback(
    async (messageId: string, modelId?: string) => {
      if (lifecycle.controller || lifecycle.managing === activeConversationId)
        return
      const index = messages.findIndex((message) => message.id === messageId)
      if (index < 0) return
      const source = [...messages.slice(0, index)]
        .reverse()
        .find((message) => message.role === 'user')
      if (!source || source.filesPending) return
      const text = firstText(source.blocks)
      const error =
        metaphysicsError(metaphysics, text) ?? modelError(modelId, text)
      if (error) {
        setRunState({ status: 'error', message: error })
        return
      }
      updateMessages(activeConversationId, (current) => current.slice(0, index))
      await sendTextMessage(text, {
        reuseUser: true,
        parentMessageId: source.id,
        previousMessages: messages,
        modelId,
      })
    },
    [
      activeConversationId,
      messages,
      sendTextMessage,
      lifecycle,
      updateMessages,
      metaphysics,
      setRunState,
    ]
  )

  const retryLast = useCallback(() => {
    if (
      lifecycle.managing === activeConversationId ||
      runState.status !== 'error' ||
      !runState.retryable ||
      lifecycle.readback
    )
      return
    const attempt = lastAttempt.current
    if (
      attempt &&
      attempt.workspace === lifecycle.workspace &&
      attempt.history === lifecycle.history &&
      attempt.conversationId === activeConversationId
    ) {
      if (!attempt.payload.parent_message_id) {
        const error = metaphysicsError(metaphysics, attempt.payload.message)
        if (error) {
          setRunState({ status: 'error', message: error })
          return
        }
        updateMessages(activeConversationId, (current) =>
          current.filter(
            (item) =>
              item.id !== attempt.userMessageId &&
              item.id !== attempt.assistantMessageId
          )
        )
        return sendTextMessage(attempt.payload.message, {
          retryPayload: attempt.payload,
          fileDraft: runState.retryDraft,
        })
      }
      return editMessage(
        attempt.userMessageId,
        attempt.payload.message,
        attempt.modelId,
        attempt.payload
      )
    }
  }, [
    activeConversationId,
    lifecycle,
    editMessage,
    sendTextMessage,
    updateMessages,
    runState,
    setRunState,
    metaphysics,
  ])

  const setFeedback = useAiFeedback(
    userId,
    activeConversationId,
    messages,
    updateMessage,
    updateAiFeedback
  )

  const selectPersona = useCallback(
    (personaId: string | null) => {
      if (!userId) return
      if (
        personaId !== null &&
        !personas.some((persona) => persona.id === personaId)
      )
        return
      setSelectedPersonaId(personaId)
    },
    [personas, userId]
  )

  const toggleSkill = useCallback(
    (skillId: string) => {
      if (!userId || !skills.some((skill) => skill.id === skillId)) return
      setSelectedSkillIds((current) => {
        if (current.includes(skillId)) {
          return current.filter((id) => id !== skillId)
        }
        if (current.length >= MAX_SELECTED_AI_SKILLS) return current
        return [...current, skillId]
      })
    },
    [skills, userId]
  )

  const savePersona = useCallback(
    async ({ id, ...payload }: AiPersonaDraft) => {
      if (!userId) throw new Error('登录后可以管理自己的角色。')
      const workspace = lifecycle.workspace
      const saved = id
        ? await updateAiPersona(id, payload)
        : await createAiPersona(payload)
      if (!saved) throw new Error('角色保存失败，请重试。')
      if (lifecycle.workspace !== workspace) return saved
      setPersonas((items) => [
        saved,
        ...items.filter((item) => item.id !== saved.id),
      ])
      setCapabilityStatus('ready')
      return saved
    },
    [userId, lifecycle]
  )

  const removePersona = useCallback(
    async (personaId: string) => {
      if (!userId) throw new Error('登录后可以管理自己的角色。')
      const workspace = lifecycle.workspace
      await deleteAiPersona(personaId)
      if (lifecycle.workspace !== workspace) return
      setPersonas((items) => items.filter((item) => item.id !== personaId))
      setSelectedPersonaId((current) =>
        current === personaId ? null : current
      )
    },
    [userId, lifecycle]
  )

  const saveSkill = useCallback(
    async ({ id, ...payload }: AiSkillDraft) => {
      if (!userId) throw new Error('登录后可以管理自己的 Skills。')
      const workspace = lifecycle.workspace
      const saved = id
        ? await updateAiSkill(id, payload)
        : await createAiSkill(payload)
      if (!saved) throw new Error('Skill 保存失败，请重试。')
      if (lifecycle.workspace !== workspace) return saved
      setSkills((items) => [
        saved,
        ...items.filter((item) => item.id !== saved.id),
      ])
      setCapabilityStatus('ready')
      return saved
    },
    [userId, lifecycle]
  )

  const removeSkill = useCallback(
    async (skillId: string) => {
      if (!userId) throw new Error('登录后可以管理自己的 Skills。')
      const workspace = lifecycle.workspace
      await deleteAiSkill(skillId)
      if (lifecycle.workspace !== workspace) return
      setSkills((items) => items.filter((item) => item.id !== skillId))
      setSelectedSkillIds((current) => current.filter((id) => id !== skillId))
    },
    [userId, lifecycle]
  )

  const historyControls: AiHistoryControls | undefined = userId
    ? {
        ...historyList.controls,
        ...olderControls,
        disabled: managing || runState.status === 'running',
        canManage,
        onExport: async (id: string, signal: AbortSignal) => {
          const revision = revisionFor(id)
          if (revision == null || isLocalId(id)) throw new Error()
          try {
            await exportConversation(id, revision, signal)
          } catch (error) {
            if (
              !signal.aborted &&
              (error as { status?: number })?.status === 409
            ) {
              refreshList()
              if (lifecycle.active === id && !lifecycle.controller)
                void syncHistory(id)
              throw Object.assign(new Error(), { name: 'HistoryConflict' })
            }
            throw error
          }
        },
        onManage: async (...args) => {
          const owner = lifecycle.workspace
          try {
            await manage(...args)
          } catch (error) {
            // Keep the current page and retry target after transient failures.
            if (
              owner === lifecycle.workspace &&
              error instanceof Error &&
              error.name === 'HistoryConflict'
            )
              refreshList()
            throw error
          }
          if (owner === lifecycle.workspace) refreshList()
        },
      }
    : undefined

  return {
    metaphysics,
    historyControls,
    conversations:
      userId && !historyList.current
        ? conversations.filter((item) => isLocalId(item.id))
        : conversations,
    activeConversationId,
    messages,
    runState,
    ...workspace,
    reasoningEffort,
    setReasoningEffort,
    personas,
    skills,
    selectedPersonaId,
    selectedSkillIds,
    capabilityStatus,
    capabilityError,
    isAuthenticated: Boolean(userId),
    accountKey: userId,
    startConversation: () => {
      historyList.reset()
      return startConversation()
    },
    selectConversation,
    sendMessage,
    stop,
    editMessage,
    regenerate,
    retryLast,
    setFeedback,
    selectPersona,
    toggleSkill,
    refreshCapabilities,
    savePersona,
    removePersona,
    saveSkill,
    removeSkill,
  }
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'AI 请求失败，请稍后重试。'
}

function modelError(modelId: string | undefined, text: string) {
  return modelId === '' && !canSubmitWithoutModel(text)
    ? '请选择可用模型后重试。'
    : null
}

function providerProfileId(modelId: string) {
  return modelId.startsWith('profile:')
    ? modelId.slice('profile:'.length)
    : null
}

function publicModelId(modelId: string) {
  return modelId.startsWith('model:') ? modelId.slice('model:'.length) : null
}
