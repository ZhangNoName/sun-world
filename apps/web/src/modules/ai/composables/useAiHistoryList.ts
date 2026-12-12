import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchAiConversations, type AiConversationsResponse } from '../api'
import type { WorkspaceLoad } from './useAiWorkspaceData'

const pageSize = 30
type Cursor = { cursor_time: string; cursor_id: string }
const initial = { query: '', newestFirst: true, archived: false }

export function useAiHistoryList(
  userId: number | null,
  receive: (rows: AiConversationsResponse, append?: boolean) => void
) {
  const [owner, setOwner] = useState(userId)
  const [filters, setFilters] = useState(initial)
  const { query, newestFirst, archived } = filters
  const [request, setRequest] = useState<{ cursor?: Cursor }>({})
  const [next, setNext] = useState<Cursor>()
  const [status, setStatus] = useState<WorkspaceLoad['status']>(
    userId ? 'loading' : 'ready'
  )
  const lastQuery = useRef('')
  const [loaded, setLoaded] = useState<typeof filters>()
  const refresh = useCallback(() => setRequest({}), [])
  const reset = useCallback(() => {
    setFilters(initial)
    setRequest((current) => (current.cursor ? {} : current))
  }, [])

  useEffect(() => {
    if (owner === userId) return
    setOwner(userId)
    reset()
    lastQuery.current = ''
    setLoaded(undefined)
  }, [owner, reset, userId])

  useEffect(() => {
    if (owner !== userId) return
    if (!userId) {
      setStatus('ready')
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    setStatus('loading')
    const q = query.trim()
    async function load() {
      lastQuery.current = q
      try {
        const rows = await fetchAiConversations(
          {
            archived,
            order: newestFirst ? 'desc' : 'asc',
            q: q || undefined,
            limit: pageSize + 1,
            ...request.cursor,
          },
          signal
        )
        if (signal.aborted) return
        if (!rows) throw new Error()
        const items = rows.slice(0, pageSize)
        if (request.cursor) receive(items, true)
        else if (archived || q || !newestFirst) receive(items, false)
        else receive(items)
        const last = items.at(-1)
        // Preserve server precision, including microseconds and the ID tie-breaker.
        setNext(
          rows.length > pageSize && last?.updated_at
            ? { cursor_time: last.updated_at, cursor_id: last.id }
            : undefined
        )
        setLoaded(filters)
        setStatus('ready')
      } catch {
        if (!signal.aborted) setStatus('error')
      }
    }
    const timer =
      q && q !== lastQuery.current ? setTimeout(load, 250) : undefined
    if (timer === undefined) void load()
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [owner, userId, filters, request, receive, query, archived, newestFirst])

  function change(partial: Partial<typeof filters>) {
    setFilters((current) => ({ ...current, ...partial }))
    refresh()
  }

  const current = owner === userId && loaded === filters
  return {
    historyLoad: { status, retry: () => setRequest((prev) => ({ ...prev })) },
    historyList: {
      refresh,
      reset,
      current,
      controls: {
        ...filters,
        onQueryChange: (query: string) =>
          change({ query: query.slice(0, 500) }),
        onNewestFirstChange: (newestFirst: boolean) => change({ newestFirst }),
        onArchivedChange: (archived: boolean) => change({ archived }),
        hasMore: current && !!next && status !== 'error',
        loading: status === 'loading',
        onLoadMore: () => {
          if (current && next && status === 'ready')
            setRequest({ cursor: next })
        },
      },
    },
  }
}
