import { act, renderHook } from '@testing-library/react'
import * as api from '../api'
import { useAiConversations } from './useAiConversations'

vi.mock('../api')

const detail = vi.mocked(api.fetchAiConversation)
const change = vi.mocked(api.updateAiConversation)
const remove = vi.mocked(api.deleteAiConversation)
const summary = { id: 'saved', title: '工作记录', history_revision: 4 }
function page(
  sequences: number[],
  next_before?: number,
  history_revision = 4
): NonNullable<api.AiConversationResponse> {
  return {
    ...summary,
    next_before,
    history_revision,
    messages: sequences.map((sequence) => ({
      id: 'msg-' + sequence,
      conversation_id: 'saved',
      sequence,
      blocks: [],
      role: sequence % 2 ? 'user' : 'assistant',
      status: 'completed',
    })),
  }
}

async function open() {
  const hook = renderHook((userId: number) => useAiConversations(userId), {
    initialProps: 7,
  })
  const { result } = hook
  detail.mockResolvedValueOnce(page([3, 4], 3))
  await act(async () => {
    result.current.addHistory([summary])
    result.current.selectConversation(summary.id)
  })
  return hook
}
beforeEach(() => vi.resetAllMocks())

it('keeps the active transcript through renames, archive and restore and passes the resulting version to older reads', async () => {
  const { result } = await open()
  change.mockResolvedValueOnce({
    ...summary,
    title: '笔记',
    history_revision: 5,
  })
  await act(() => result.current.manage('saved', 'rename', '笔记'))
  expect(change).toHaveBeenCalledWith('saved', {
    title: '笔记',
    expected_revision: 4,
  })
  expect(result.current.conversations.at(-1)?.title).toBe('笔记')
  change.mockResolvedValueOnce({
    ...summary,
    archived: true,
    history_revision: 6,
  })
  await act(() => result.current.manage('saved', 'archive'))
  expect(change).toHaveBeenLastCalledWith('saved', {
    archived: true,
    expected_revision: 5,
  })
  expect(result.current.conversations.some((item) => item.id === 'saved')).toBe(
    false
  )
  expect(result.current.activeConversationId).toBe('saved')
  act(() =>
    result.current.addHistory(
      [{ ...summary, archived: true, history_revision: 6 }],
      false
    )
  )
  change.mockResolvedValueOnce({
    ...summary,
    archived: false,
    history_revision: 7,
  })
  await act(() => result.current.manage('saved', 'restore'))
  expect(change).toHaveBeenLastCalledWith('saved', {
    archived: false,
    expected_revision: 6,
  })
  detail.mockResolvedValueOnce(page([1, 2, 3], undefined, 7))
  await act(() => result.current.olderControls.onLoadOlder())
  expect(detail).toHaveBeenLastCalledWith('saved', expect.any(AbortSignal), {
    before: 3,
    revision: 7,
  })
  expect(result.current.messages.map((m) => m.id)).toEqual([
    'msg-1',
    'msg-2',
    'msg-3',
    'msg-4',
  ])
  expect(result.current.olderControls.hasOlder).toBe(false)
})

it('does not silently apply a destructive action to a different revision from the sidebar', async () => {
  const { result } = await open()
  act(() => result.current.addHistory([{ ...summary, history_revision: 9 }]))
  remove.mockRejectedValueOnce({ status: 409 })
  detail.mockResolvedValueOnce(page([8, 9], 8, 9))
  await act(async () => {
    await expect(
      result.current.manage('saved', 'delete')
    ).rejects.toMatchObject({ name: 'HistoryConflict' })
  })
  expect(remove).toHaveBeenCalledWith('saved', 4)
  expect(result.current.messages[0].id).toBe('msg-8')
  expect(remove).toHaveBeenCalledOnce()
  remove.mockResolvedValueOnce(null)
  await act(() => result.current.manage('saved', 'delete'))
  expect(remove).toHaveBeenLastCalledWith('saved', 9)
  expect(result.current.activeConversationId).toMatch(/^chat-local-/)
  expect(result.current.messages).toHaveLength(0)
  expect(result.current.canManage('saved')).toBe(false)
  expect(result.current.olderControls.hasOlder).toBe(false)
})

it('only shows the newest window after a version change, and keeps a failed older read retryable', async () => {
  const { result } = await open()
  detail
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce({ status: 409 })
    .mockResolvedValueOnce(page([5, 6], 5, 6))
  await act(() => result.current.olderControls.onLoadOlder())
  expect(result.current.olderControls.olderError).toContain('加载失败')
  await act(() => result.current.olderControls.onLoadOlder())
  expect(result.current.olderControls.olderError).toContain('会话已变化')
  expect(result.current.messages[0].id).toBe('msg-3')
  await act(() => result.current.olderControls.onLoadOlder())
  expect(detail).toHaveBeenLastCalledWith('saved', expect.any(AbortSignal))
  expect(result.current.messages.map((m) => m.id)).toEqual(['msg-5', 'msg-6'])
})

it('aborts pending older pages on selection changes and ignores late results', async () => {
  const { result } = await open()
  const older = Promise.withResolvers<api.AiConversationResponse>()
  detail.mockReturnValueOnce(older.promise)
  act(() => {
    void result.current.olderControls.onLoadOlder()
  })
  const signal = detail.mock.calls.at(-1)?.[1]
  act(() => {
    result.current.startConversation()
  })
  await act(async () => older.resolve(page([1, 2])))
  expect(signal?.aborted).toBe(true)
  expect(result.current.olderControls.hasOlder).toBe(false)
  expect(result.current.messages).toEqual([])
})

it('a failed delete keeps the chat and a late success cannot delete a new account’s copy', async () => {
  const { result, rerender } = await open()
  remove.mockRejectedValueOnce(new Error('offline'))
  await act(async () => {
    await expect(result.current.manage('saved', 'delete')).rejects.toThrow(
      'offline'
    )
  })
  expect(result.current.activeConversationId).toBe('saved')
  const pending = Promise.withResolvers<null>()
  remove.mockReturnValueOnce(pending.promise)
  act(() => {
    void result.current.manage('saved', 'delete')
  })
  rerender(8)
  detail.mockResolvedValueOnce(page([10], undefined, 10))
  await act(async () => result.current.selectConversation('saved'))
  await act(async () => pending.resolve(null))
  expect(result.current.activeConversationId).toBe('saved')
  expect(result.current.messages[0].id).toBe('msg-10')
})
