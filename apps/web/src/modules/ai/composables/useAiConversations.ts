import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AiUiMessage,
  AiUiConversation,
  AiRunState,
  AiHistoryControls,
} from '@sun-world/ai-ui'
import {
  fetchAiConversation,
  updateAiConversation,
  deleteAiConversation,
  type AiConversationsResponse,
} from '../api'
import { isMetaphysicsMessage } from '../composer-commands'
import { useAiOlderMessages } from './useAiOlderMessages'
import { localId, mapMessage, isLocalId } from './chatMessages'

const now = () => new Date().toISOString()
function newConversation(): AiUiConversation {
  return { id: localId('chat'), title: '新对话', updatedAt: now() }
}

function waitForHistory(delay: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, delay)
    signal.addEventListener('abort', done, { once: true })
    if (signal.aborted) done()
  })
}

export function useAiConversations(userId: number | null) {
  const [initialConversation] = useState(newConversation)
  const [conversations, setConversations] = useState<AiUiConversation[]>([
    initialConversation,
  ])
  const [activeConversationId, setActiveConversationId] = useState(
    initialConversation.id
  )
  const [messagesByConversation, setMessagesByConversation] = useState<
    Record<string, AiUiMessage[]>
  >({ [initialConversation.id]: [] })
  const [managingId, setManagingId] = useState<string | null>(null)
  const [runState, setRunState] = useState<AiRunState>({ status: 'idle' })
  const revisions = useRef(new Map<string, number>()).current
  // A fresh list must never authorize edits against an older visible transcript.
  const summaries = useRef(new Map<string, number>()).current
  const lifecycle = useRef({
    active: initialConversation.id,
    awaitingList: true,
    managing: null as string | null,
    older: null as AbortController | null,
    workspace: 0,
    history: 0,
    controller: null as AbortController | null,
    readback: null as AbortController | null,
  }).current

  const updateMessages = useCallback(
    (id: string, update: (messages: AiUiMessage[]) => AiUiMessage[]) => {
      setMessagesByConversation((current) => ({
        ...current,
        [id]: update(current[id] ?? []),
      }))
    },
    []
  )

  const { resetPage, cancelOlder, olderControls } = useAiOlderMessages(
    activeConversationId,
    revisions,
    lifecycle,
    updateMessages
  )

  useEffect(() => {
    const invalidateRequests = () => {
      ++lifecycle.workspace
      lifecycle.readback?.abort()
      lifecycle.older?.abort()
      lifecycle.older = null
      ++lifecycle.history
      lifecycle.controller?.abort()
      lifecycle.controller = null
    }
    invalidateRequests()
    resetPage()
    revisions.clear()
    summaries.clear()
    lifecycle.managing = null
    setManagingId(null)
    lifecycle.awaitingList = true
    const blank = newConversation()
    lifecycle.active = blank.id
    setConversations([blank])
    setActiveConversationId(blank.id)
    setMessagesByConversation({ [blank.id]: [] })
    setRunState({ status: 'idle' })
    return invalidateRequests
  }, [lifecycle, revisions, summaries, userId, resetPage])

  const addHistory = useCallback(
    (history: AiConversationsResponse, append?: boolean) => {
      // The initial request can finish after the first send has acquired its
      // server ID. Preserve that turn until a newer list reconciles it.
      const adopted =
        lifecycle.awaitingList && append === undefined ? lifecycle.active : null
      lifecycle.awaitingList = false
      const rows = history ?? []
      if (!append) summaries.clear()
      for (const item of rows) {
        if (typeof item.history_revision === 'number')
          summaries.set(item.id, item.history_revision)
      }
      setConversations((current) => {
        const previous = new Map(current.map((item) => [item.id, item]))
        const items = append
          ? [...current]
          : current.filter((item) => isLocalId(item.id) || item.id === adopted)
        const known = new Set(items.map((item) => item.id))
        for (const item of rows) {
          if (known.has(item.id)) continue
          known.add(item.id)
          const optimistic =
            item.history_revision == null && previous.get(item.id)
          items.push(
            optimistic || {
              id: item.id,
              title: item.title,
              updatedAt: item.updated_at,
            }
          )
        }
        return items
      })
    },
    [summaries, lifecycle]
  )

  const startConversation = useCallback(() => {
    resetPage()
    lifecycle.readback?.abort()
    ++lifecycle.history
    const currentConversation = conversations.find(
      (conversation) => conversation.id === activeConversationId
    )
    const currentMessages = messagesByConversation[activeConversationId] ?? []
    const isBlankLocalConversation =
      runState.status !== 'running' &&
      currentConversation &&
      isLocalId(currentConversation.id) &&
      currentConversation.title === '新对话' &&
      currentMessages.length === 0

    if (isBlankLocalConversation) {
      setActiveConversationId(currentConversation.id)
      setRunState({ status: 'idle' })
      return currentConversation
    }

    lifecycle.controller?.abort()
    const conversation = newConversation()
    setConversations((items) => [conversation, ...items])
    setMessagesByConversation((items) => ({
      ...items,
      [conversation.id]: [],
    }))
    lifecycle.active = conversation.id
    setActiveConversationId(conversation.id)
    setRunState({ status: 'idle' })
    return conversation
  }, [
    activeConversationId,
    conversations,
    messagesByConversation,
    runState.status,
    lifecycle,
    resetPage,
  ])

  const refreshConversation = useCallback(
    async (conversationId: string, signal?: AbortSignal) => {
      const generation = lifecycle.history
      const workspace = lifecycle.workspace
      const conversation = await fetchAiConversation(conversationId, signal)
      if (
        !conversation ||
        signal?.aborted ||
        lifecycle.history !== generation ||
        lifecycle.workspace !== workspace
      )
        return
      resetPage(conversationId, conversation.next_before)
      if (typeof conversation.history_revision === 'number')
        revisions.set(conversationId, conversation.history_revision)
      else revisions.delete(conversationId)
      setMessagesByConversation((current) => {
        const previous = new Map(
          current[conversationId]?.map((message) => [message.id, message])
        )
        return {
          ...current,
          [conversationId]: (conversation.messages ?? []).map((item) => {
            const message = mapMessage(item)
            const existing = previous.get(message.id)
            return existing
              ? {
                  ...message,
                  renderKey: existing.renderKey,
                  createdAt: message.createdAt ?? existing.createdAt,
                  reasoningSummary:
                    message.reasoningSummary ?? existing.reasoningSummary,
                  model: existing.model,
                  metrics: existing.metrics,
                }
              : message
          }),
        }
      })
      return conversation
    },
    [lifecycle, revisions, resetPage]
  )

  const syncHistory = useCallback(
    async (
      conversationId: string,
      edit?: { replyId?: string; mayRetry: boolean }
    ) => {
      lifecycle.readback?.abort()
      const controller = new AbortController()
      lifecycle.readback = controller
      const { signal } = controller
      if (edit) {
        setRunState((current) =>
          current.status === 'error'
            ? { ...current, retryable: false }
            : current
        )
      }
      try {
        const delays = [0, 250, 750, 1500, 3000, 5000]
        for (let poll = 0; !edit || poll < delays.length; poll++) {
          const delay = delays[Math.min(poll, delays.length - 1)]
          if (delay) await waitForHistory(delay, signal)
          if (signal.aborted) return
          const saved = await refreshConversation(conversationId, signal)
          if (!saved || signal.aborted) return
          if (
            edit?.replyId &&
            saved.messages?.some((message) => message.id === edit.replyId)
          ) {
            setRunState({ status: 'idle' })
            return
          }
          if (!saved.history_pending) {
            if (edit?.mayRetry) {
              setRunState((current) =>
                current.status === 'error'
                  ? { ...current, retryable: true }
                  : current
              )
            }
            return
          }
        }
      } catch (error) {
        if (signal.aborted) return
        if (!edit && error instanceof Error) {
          setRunState({ status: 'error', message: error.message })
          return
        }
      } finally {
        if (lifecycle.readback === controller) lifecycle.readback = null
      }
      setRunState({
        status: 'error',
        message: '暂时无法确认最新会话记录，请重新打开会话查看。',
      })
    },
    [lifecycle, refreshConversation]
  )

  const selectConversation = useCallback(
    (conversationId: string) => {
      lifecycle.readback?.abort()
      ++lifecycle.history
      lifecycle.controller?.abort()
      resetPage()
      lifecycle.active = conversationId
      setActiveConversationId(conversationId)
      setRunState({ status: 'idle' })
      if (userId === null || isLocalId(conversationId)) return
      void syncHistory(conversationId)
    },
    [lifecycle, userId, syncHistory, resetPage]
  )

  const updateMessage = useCallback(
    (
      conversationId: string,
      messageId: string,
      update: (message: AiUiMessage) => AiUiMessage
    ) => {
      updateMessages(conversationId, (messages) =>
        messages.map((message) =>
          message.id === messageId ? update(message) : message
        )
      )
    },
    [updateMessages]
  )

  const noteTurn = useCallback((conversationId: string, text: string) => {
    const title = isMetaphysicsMessage(text) ? '观象研习' : text.slice(0, 48)
    setConversations((items) =>
      items.map((item) =>
        item.id === conversationId
          ? {
              ...item,
              title: item.title === '新对话' ? title : item.title,
              updatedAt: now(),
            }
          : item
      )
    )
  }, [])

  const appendTurn = useCallback(
    (
      conversationId: string,
      userMessage: AiUiMessage | null,
      assistantMessage: AiUiMessage,
      text: string
    ) => {
      setMessagesByConversation((current) => ({
        ...current,
        [conversationId]: [
          ...(current[conversationId] ?? []),
          ...(userMessage ? [userMessage] : []),
          assistantMessage,
        ],
      }))
      // A rejected upload never creates a conversation on the server.
      if (userMessage && !userMessage.filesPending)
        noteTurn(conversationId, text)
    },
    [noteTurn]
  )

  const adoptConversation = useCallback(
    (previousId: string, serverConversationId: string) => {
      if (previousId === serverConversationId) return
      setMessagesByConversation((current) => {
        if (!current[previousId]) return current
        const migrated = current[previousId].map((message) => ({
          ...message,
          conversationId: serverConversationId,
        }))
        const next = { ...current, [serverConversationId]: migrated }
        delete next[previousId]
        return next
      })
      setConversations((items) => {
        if (!items.some((item) => item.id === previousId)) return items
        return items
          .filter((item) => item.id !== serverConversationId)
          .map((item) =>
            item.id === previousId
              ? { ...item, id: serverConversationId }
              : item
          )
      })
      if (lifecycle.active === previousId)
        lifecycle.active = serverConversationId
      setActiveConversationId((current) =>
        current === previousId ? serverConversationId : current
      )
    },
    [lifecycle]
  )

  function removeConversation(id: string) {
    summaries.delete(id)
    revisions.delete(id)
    setConversations((items) => items.filter((item) => item.id !== id))
    setMessagesByConversation((items) => {
      const next = { ...items }
      delete next[id]
      return next
    })
    if (lifecycle.active === id) {
      lifecycle.readback?.abort()
      resetPage()
      ++lifecycle.history
      const blank = newConversation()
      lifecycle.active = blank.id
      setConversations((items) => [blank, ...items])
      setActiveConversationId(blank.id)
      setRunState({ status: 'idle' })
    }
  }

  function revisionFor(id: string) {
    return (
      (lifecycle.active === id ? revisions.get(id) : undefined) ??
      summaries.get(id) ??
      revisions.get(id)
    )
  }

  const manage: AiHistoryControls['onManage'] = async (id, action, title) => {
    const workspace = lifecycle.workspace
    const revision = revisionFor(id)
    if (
      revision == null ||
      isLocalId(id) ||
      lifecycle.controller ||
      lifecycle.managing
    )
      throw new Error()
    lifecycle.managing = id
    setManagingId(id)
    if (lifecycle.active === id) cancelOlder()
    try {
      if (action === 'delete') {
        await deleteAiConversation(id, revision)
        if (lifecycle.workspace === workspace) removeConversation(id)
        return
      }
      const saved = await updateAiConversation(id, {
        expected_revision: revision,
        ...(action === 'rename'
          ? { title }
          : { archived: action === 'archive' }),
      })
      if (lifecycle.workspace !== workspace) return
      if (!saved || saved.id !== id || saved.history_revision == null)
        throw new Error()
      summaries.set(id, saved.history_revision)
      if (revisions.get(id) === revision)
        revisions.set(id, saved.history_revision)
      if (lifecycle.active === id && lifecycle.readback) void syncHistory(id)
      setConversations((items) =>
        action === 'rename'
          ? items.map((item) =>
              item.id === id
                ? { ...item, title: saved.title, updatedAt: saved.updated_at }
                : item
            )
          : items.filter((item) => item.id !== id)
      )
    } catch (error) {
      if (lifecycle.workspace !== workspace) return
      const status = (error as { status?: number })?.status
      if (status === 404) removeConversation(id)
      if (status === 409 || status === 404) {
        if (lifecycle.active === id) void syncHistory(id)
        throw Object.assign(new Error(), { name: 'HistoryConflict' })
      }
      throw error
    } finally {
      if (lifecycle.workspace === workspace) {
        lifecycle.managing = null
        setManagingId(null)
      }
    }
  }

  return {
    manage,
    managing: managingId === activeConversationId,
    revisionFor,
    canManage: (id: string) =>
      !isLocalId(id) && (summaries.has(id) || revisions.has(id)),
    cancelOlder,
    olderControls: {
      ...olderControls,
      onLoadOlder: () => olderControls.onLoadOlder(syncHistory),
    },
    revisions,
    lifecycle,
    runState,
    setRunState,
    conversations,
    activeConversationId,
    messages: messagesByConversation[activeConversationId] ?? [],
    addHistory,
    startConversation,
    selectConversation,
    syncHistory,
    appendTurn,
    noteTurn,
    adoptConversation,
    updateMessages,
    updateMessage,
  }
}
