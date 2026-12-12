import { act, renderHook } from '@testing-library/react'
import { fetchAiConversation, type AiConversationResponse } from '../api'
import { useAiConversations } from './useAiConversations'

vi.mock('../api', () => ({ fetchAiConversation: vi.fn() }))

it('discards old history when the next account opens the same conversation ID', async () => {
  const first = Promise.withResolvers<AiConversationResponse>()
  const second = Promise.withResolvers<AiConversationResponse>()
  vi.mocked(fetchAiConversation)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
  const { result, rerender } = renderHook(
    ({ userId }) => useAiConversations(userId),
    { initialProps: { userId: 7 } }
  )
  act(() => result.current.selectConversation('shared-id'))
  rerender({ userId: 8 })
  act(() => result.current.selectConversation('shared-id'))
  const detail = (id: string): AiConversationResponse => ({
    id: 'shared-id',
    title: 'Saved',
    created_at: '',
    updated_at: '',
    messages: [
      {
        id,
        conversation_id: 'shared-id',
        sequence: 1,
        role: 'user',
        blocks: [],
        status: 'completed',
        created_at: '',
        updated_at: '',
      },
    ],
  })
  await act(async () => second.resolve(detail('current-account-turn')))
  await act(async () => first.resolve(detail('previous-account-turn')))
  expect(result.current.messages.map(({ id }) => id)).toEqual([
    'current-account-turn',
  ])
})

it('moves optimistic turn IDs to the confirmed conversation and never loads guest history', () => {
  vi.mocked(fetchAiConversation).mockClear()
  const { result } = renderHook(() => useAiConversations(null))
  const local = result.current.activeConversationId
  act(() => {
    result.current.appendTurn(
      local,
      {
        id: 'user-local-1',
        role: 'user',
        conversationId: local,
        blocks: [],
        status: 'completed',
      },
      {
        id: 'assistant-local-1',
        role: 'assistant',
        conversationId: local,
        blocks: [],
        status: 'streaming',
      },
      'hello'
    )
    result.current.adoptConversation(local, 'guest-session')
  })
  const guestTurn = result.current.messages
  expect(guestTurn.map((message) => message.conversationId)).toEqual([
    'guest-session',
    'guest-session',
  ])
  act(() => {
    result.current.startConversation()
  })
  expect(result.current.activeConversationId).not.toBe('guest-session')
  expect(result.current.messages).toEqual([])
  act(() => result.current.selectConversation('guest-session'))
  expect(result.current.messages).toEqual(guestTurn)
  expect(fetchAiConversation).not.toHaveBeenCalled()
})

it.each(['history first', 'ack first'])(
  'reconciles the active optimistic conversation when %s',
  (order) => {
    const { result } = renderHook(() => useAiConversations(7))
    const local = result.current.activeConversationId
    const history = ['server', 'other'].map((id) => ({
      id,
      title: id,
      created_at: '',
      updated_at: '',
    }))
    act(() => {
      result.current.appendTurn(
        local,
        {
          id: 'optimistic',
          conversationId: local,
          role: 'user',
          status: 'completed',
          blocks: [],
        },
        {
          id: 'reply',
          conversationId: local,
          role: 'assistant',
          status: 'streaming',
          blocks: [],
        },
        'local title'
      )
      if (order === 'history first') result.current.addHistory(history)
      result.current.adoptConversation(local, 'server')
      if (order === 'ack first') result.current.addHistory(history)
    })
    expect(
      result.current.conversations.map(({ id, title }) => [id, title])
    ).toEqual([
      ['server', 'local title'],
      ['other', 'other'],
    ])
    expect(
      result.current.messages.map(({ id, conversationId }) => [
        id,
        conversationId,
      ])
    ).toEqual([
      ['optimistic', 'server'],
      ['reply', 'server'],
    ])
  }
)
