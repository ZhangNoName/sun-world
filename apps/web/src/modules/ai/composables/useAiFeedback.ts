import { useEffect, useRef } from 'react'

import type { AiUiMessage } from '@sun-world/ai-ui'

import { isLocalId } from './chatMessages'

type Feedback = 'like' | 'dislike' | 'none'
type PendingFeedback = {
  desired: Feedback
  saved: Feedback
  revision: number
}

export function useAiFeedback(
  userId: number | null,
  conversationId: string,
  messages: AiUiMessage[],
  updateMessage: (
    conversationId: string,
    messageId: string,
    update: (message: AiUiMessage) => AiUiMessage
  ) => void,
  writeFeedback: (id: string, value: Feedback) => Promise<unknown>
) {
  const pending = useRef(new Map<string, PendingFeedback>())

  useEffect(() => {
    const requests = pending.current
    return () => requests.clear()
  }, [userId])

  return (messageId: string, value: Feedback) => {
    const target = messages.find((message) => message.id === messageId)
    if (target?.role !== 'assistant') return
    updateMessage(conversationId, messageId, (message) => ({
      ...message,
      feedback: value === 'none' ? null : value,
      feedbackError: false,
    }))
    if (!userId || isLocalId(messageId)) return

    // Serialize writes per reply so an earlier request cannot win on the server.
    const requests = pending.current
    const current = requests.get(messageId)
    if (current) {
      current.desired = value
      current.revision++
      return
    }
    const request: PendingFeedback = {
      desired: value,
      saved: target.feedback ?? 'none',
      revision: 0,
    }
    requests.set(messageId, request)

    async function save() {
      while (requests.get(messageId) === request) {
        const { desired: submitted, revision } = request
        try {
          await writeFeedback(messageId, submitted)
          request.saved = submitted
        } catch {
          if (requests.get(messageId) !== request) return
          if (revision !== request.revision) continue
          const previous = request.saved === 'none' ? null : request.saved
          updateMessage(conversationId, messageId, (message) =>
            (message.feedback ?? 'none') === submitted
              ? { ...message, feedback: previous, feedbackError: true }
              : message
          )
        }
        if (
          submitted === request.desired &&
          requests.get(messageId) === request
        )
          requests.delete(messageId)
      }
    }
    void save()
  }
}
