import { act, renderHook } from '@testing-library/react'
import type { AiConversationsResponse, fetchAiConversations } from '../api'
import { useAiHistoryList } from './useAiHistoryList'

const get = vi.hoisted(() =>
  vi.fn<
    (
      path: string,
      options: {
        query: Parameters<typeof fetchAiConversations>[0]
        config: { signal: AbortSignal; suppressErrorToast: boolean }
      }
    ) => Promise<AiConversationsResponse>
  >()
)
vi.mock('@/shared/api', () => ({ apiGet: get }))

const timestamp = '2026-12-12T08:03:26.812345+08:00'
const page = Array.from({ length: 31 }, (_, i) => ({
  id: `chat-${100 - i}`,
  title: `记录 ${i + 1}`,
  created_at: timestamp,
  updated_at: timestamp,
}))
const first = { archived: false, order: 'desc', limit: 31 }
const next = { ...first, cursor_time: timestamp, cursor_id: page[29].id }

function setup(account: number | null = 7) {
  const receive = vi.fn()
  const view = renderHook(
    (userId: number | null) => useAiHistoryList(userId, receive),
    { initialProps: account }
  )
  return {
    ...view,
    receive,
    controls: () => view.result.current.historyList.controls,
  }
}

beforeEach(() => {
  get.mockReset().mockResolvedValue([])
})
afterEach(() => vi.useRealTimers())

it('cancels the previous account page and requests only the default first page for the next account', async () => {
  const stale = Promise.withResolvers<AiConversationsResponse>()
  get
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce(page)
    .mockReturnValueOnce(stale.promise)
  const { rerender, controls, receive } = setup()
  await act(async () => undefined)
  await act(async () => controls().onArchivedChange(true))
  expect(receive).toHaveBeenLastCalledWith(page.slice(0, 30), false)
  act(() => controls().onLoadMore())
  const { signal } = get.mock.calls[2][1].config
  expect(get.mock.calls[2][1].query).toEqual({ ...next, archived: true })
  rerender(8)
  await act(async () => stale.resolve(page))
  expect(signal.aborted).toBe(true)
  expect(get.mock.calls.slice(3).map(([, { query }]) => query)).toEqual([first])
  expect(controls()).toMatchObject({
    archived: false,
    newestFirst: true,
    query: '',
    hasMore: false,
  })
  expect(receive).toHaveBeenCalledTimes(3)
  expect(receive).toHaveBeenLastCalledWith([])
})

it('receives 30 rows and sends the last visible timestamp and ID unchanged for the next page', async () => {
  const more = Promise.withResolvers<AiConversationsResponse>()
  get.mockResolvedValueOnce(page).mockReturnValueOnce(more.promise)
  const { controls, receive } = setup()
  expect(controls().loading).toBe(true)
  expect(get).toHaveBeenCalledWith('/ai/v1/conversations', {
    query: first,
    config: { suppressErrorToast: true, signal: expect.any(AbortSignal) },
  })
  await act(async () => undefined)
  expect(receive).toHaveBeenCalledWith(page.slice(0, 30))
  expect(controls()).toMatchObject({ hasMore: true, loading: false })
  act(() => controls().onLoadMore())
  expect(get.mock.calls[1][1].query).toEqual(next)
  expect(controls().loading).toBe(true)
  act(() => controls().onLoadMore())
  expect(get).toHaveBeenCalledTimes(2)
  await act(async () => more.resolve([page[30]]))
  expect(receive).toHaveBeenLastCalledWith([page[30]], true)
  expect(controls()).toMatchObject({ hasMore: false, loading: false })
  act(() => controls().onLoadMore())
  expect(get).toHaveBeenCalledTimes(2)
})

it.each([
  { reason: 'exactly 30 rows', rows: page.slice(0, 30) },
  {
    reason: 'a missing timestamp on the last visible row',
    rows: page.map((row, i) =>
      i === 29 ? { ...row, updated_at: undefined } : row
    ),
  },
])('avoids a cursor request for $reason', async ({ rows }) => {
  get.mockResolvedValueOnce(rows)
  const { controls, receive } = setup()
  await act(async () => undefined)
  expect(receive).toHaveBeenCalledWith(rows.slice(0, 30))
  expect(controls().hasMore).toBe(false)
  act(() => controls().onLoadMore())
  expect(get).toHaveBeenCalledOnce()
})

it('retains the first page through a failure and retries precisely the same cursor', async () => {
  get
    .mockResolvedValueOnce(page)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([page[30]])
  const { result, controls, receive } = setup()
  await act(async () => undefined)
  await act(async () => controls().onLoadMore())
  expect(result.current.historyLoad.status).toBe('error')
  expect(result.current.historyList.current).toBe(true)
  expect(receive).toHaveBeenCalledOnce()
  expect(receive).toHaveBeenCalledWith(page.slice(0, 30))
  await act(async () => result.current.historyLoad.retry())
  expect(get.mock.calls.slice(1).map(([, { query }]) => query)).toEqual([
    next,
    next,
  ])
  expect(result.current.historyLoad.status).toBe('ready')
  expect(receive).toHaveBeenLastCalledWith([page[30]], true)
})

function advance(ms: number) {
  return act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

it('debounces edits, ignores stale searches and clears the search immediately', async () => {
  vi.useFakeTimers()
  const stale = Promise.withResolvers<AiConversationsResponse>()
  const latest = Promise.withResolvers<AiConversationsResponse>()
  get
    .mockResolvedValueOnce(page)
    .mockReturnValueOnce(stale.promise)
    .mockReturnValueOnce(latest.promise)
  const { controls, receive, result } = setup()
  await act(async () => undefined)
  act(() => controls().onQueryChange('周'))
  expect(controls().hasMore).toBe(false)
  expect(result.current.historyList.current).toBe(false)
  await advance(200)
  act(() => controls().onQueryChange('  周报  '))
  await advance(249)
  expect(get).toHaveBeenCalledOnce()
  await advance(1)
  expect(get.mock.calls[1][1].query).toEqual({ ...first, q: '周报' })
  act(() => controls().onQueryChange('旅行'))
  expect(get.mock.calls[1][1].config.signal.aborted).toBe(true)
  await advance(250)
  expect(get.mock.calls[2][1].query).toEqual({ ...first, q: '旅行' })
  await act(async () => latest.resolve([page[2]]))
  await act(async () => stale.resolve(page))
  expect(receive).toHaveBeenCalledTimes(2)
  expect(receive).toHaveBeenLastCalledWith([page[2]], false)
  expect(controls()).toMatchObject({
    query: '旅行',
    hasMore: false,
    loading: false,
  })
  await act(async () => controls().onQueryChange(''))
  expect(get.mock.calls[3][1].query).toEqual(first)
  expect(receive).toHaveBeenLastCalledWith([])
})

it('starts the archive, sort and refresh at page one and keeps the other active filters', async () => {
  vi.useFakeTimers()
  const stale = Promise.withResolvers<AiConversationsResponse>()
  get
    .mockResolvedValue(page)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce(page)
    .mockReturnValueOnce(stale.promise)
  const { result, controls, receive } = setup()
  await act(async () => undefined)
  act(() => controls().onQueryChange('项目'))
  await advance(250)
  act(() => controls().onLoadMore())
  expect(get.mock.calls[2][1].query).toEqual({ ...next, q: '项目' })
  await act(async () => controls().onArchivedChange(true))
  const archived = { ...first, archived: true, q: '项目' }
  expect(get.mock.calls[3][1].query).toEqual(archived)
  expect(get.mock.calls[2][1].config.signal.aborted).toBe(true)
  await act(async () => stale.reject(new Error('old page')))
  expect(result.current.historyLoad.status).toBe('ready')
  await act(async () => controls().onNewestFirstChange(false))
  const ascending = { ...archived, order: 'asc' }
  expect(get.mock.calls[4][1].query).toEqual(ascending)
  await act(async () => controls().onLoadMore())
  expect(get.mock.calls[5][1].query).toEqual({ ...next, ...ascending })
  expect(receive).toHaveBeenLastCalledWith(page.slice(0, 30), true)
  await act(async () => result.current.historyList.refresh())
  expect(get.mock.calls[6][1].query).toEqual(ascending)
  expect(receive).toHaveBeenLastCalledWith(page.slice(0, 30), false)
  await act(async () => result.current.historyList.reset())
  expect(get.mock.calls[7][1].query).toEqual(first)
  expect(receive).toHaveBeenLastCalledWith(page.slice(0, 30))
  await act(async () => controls().onNewestFirstChange(false))
  expect(receive).toHaveBeenLastCalledWith(page.slice(0, 30), false)
})

it('skips guest requests and ignores a late account response after logout', async () => {
  const stale = Promise.withResolvers<AiConversationsResponse>()
  get.mockReturnValueOnce(stale.promise)
  const { controls, result, rerender, receive } = setup(null)
  expect(result.current.historyLoad.status).toBe('ready')
  act(() => result.current.historyList.refresh())
  act(() => result.current.historyLoad.retry())
  expect(get).not.toHaveBeenCalled()
  rerender(7)
  expect(controls().loading).toBe(true)
  rerender(null)
  expect(get.mock.calls[0][1].config.signal.aborted).toBe(true)
  await act(async () => stale.resolve(page))
  expect(controls()).toMatchObject({ loading: false, hasMore: false })
  expect(result.current.historyLoad.status).toBe('ready')
  expect(receive).not.toHaveBeenCalled()
  expect(get).toHaveBeenCalledOnce()
})
