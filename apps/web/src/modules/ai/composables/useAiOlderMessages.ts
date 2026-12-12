import { useCallback, useState } from 'react'
import type { AiUiMessage } from '@sun-world/ai-ui'
import { fetchAiConversation } from '../api'
import { mapMessage } from './chatMessages'

interface Page {
  id: string
  before: number
  error?: string
  loading?: boolean
  stale?: boolean
}

export function useAiOlderMessages(
  id: string,
  revisions: Map<string, number>,
  lifecycle: {
    managing: string | null
    controller: AbortController | null
    older: AbortController | null
    readback: AbortController | null
  },
  updateMessages: (
    id: string,
    change: (messages: AiUiMessage[]) => AiUiMessage[]
  ) => void
) {
  const [page, setPage] = useState<Page>()
  const resetPage = useCallback(
    (id?: string, before?: number | null) => {
      lifecycle.older?.abort()
      lifecycle.older = null
      setPage(id && before ? { id, before } : undefined)
    },
    [lifecycle]
  )

  const cancelOlder = useCallback(() => {
    lifecycle.older?.abort()
    lifecycle.older = null
    setPage((current) =>
      current?.loading ? { ...current, loading: false } : current
    )
  }, [lifecycle])

  async function onLoadOlder(syncHistory: (id: string) => Promise<void>) {
    const revision = revisions.get(id)
    if (
      !page ||
      page.id !== id ||
      revision === undefined ||
      lifecycle.managing === id ||
      lifecycle.controller ||
      lifecycle.older ||
      lifecycle.readback
    )
      return
    if (page.stale) return syncHistory(id)
    const controller = new AbortController()
    lifecycle.older = controller
    setPage({ ...page, loading: true, error: undefined })
    try {
      const saved = await fetchAiConversation(id, controller.signal, {
        before: page.before,
        revision,
      })
      if (controller.signal.aborted) return
      if (!saved || saved.id !== id) throw new Error()
      if (
        saved.history_revision !== revision ||
        revisions.get(id) !== revision
      ) {
        throw Object.assign(new Error(), { status: 409 })
      }
      const older = (saved.messages ?? []).map(mapMessage)
      updateMessages(id, (current) => {
        const ids = new Set(current.map((item) => item.id))
        return [...older.filter((item) => !ids.has(item.id)), ...current]
      })
      setPage(saved.next_before ? { id, before: saved.next_before } : undefined)
    } catch (error) {
      if (controller.signal.aborted) return
      const stale = (error as { status?: number })?.status === 409
      setPage({
        ...page,
        stale,
        error: stale
          ? '会话已变化，重试将重新加载最新消息。'
          : '更早的消息加载失败，请重试。',
      })
    } finally {
      if (lifecycle.older === controller) lifecycle.older = null
    }
  }

  return {
    resetPage,
    cancelOlder,
    olderControls: {
      hasOlder: page?.id === id && revisions.has(id),
      loadingOlder: !!page?.loading,
      olderError: page?.error,
      onLoadOlder,
    },
  }
}
