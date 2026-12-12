import type { AiStreamEvent } from '@sun-world/contracts'
import {
  acknowledgedTurn,
  applyAssistantEvent,
  localId,
  runIdentity,
} from './chatMessages'

const start: AiStreamEvent = {
  version: '1',
  event_id: 'event',
  sequence: 0,
  created_at: '2026-11-19T00:00:00Z',
  type: 'run.started',
  conversation_id: 'saved-chat',
  message_id: 'reply',
  data: { user_message_id: 'saved-user' },
}

it('addresses guest, optimistic and saved turns in their respective workspaces', () => {
  const chat = localId('chat')
  expect(runIdentity(null, chat, 'saved-user')).toEqual({
    conversation_id: chat,
    parent_message_id: null,
  })
  expect(runIdentity(7, chat, localId('user'))).toEqual({
    conversation_id: undefined,
    parent_message_id: null,
  })
  expect(runIdentity(7, 'saved-chat', 'saved-user')).toEqual({
    conversation_id: 'saved-chat',
    parent_message_id: 'saved-user',
  })
})

it('adopts the server identity for the matching account or guest scope', () => {
  const saved = { conversationId: 'saved-chat', userMessageId: 'saved-user' }
  expect(acknowledgedTurn(7, start)).toEqual(saved)
  expect(acknowledgedTurn(7, { ...start, type: 'run.failed' })).toEqual(saved)
  expect(
    acknowledgedTurn(7, { ...start, type: 'run.failed', data: {} })
  ).toBeNull()
  expect(acknowledgedTurn(7, { ...start, type: 'content.delta' })).toBeNull()
  expect(acknowledgedTurn(null, start)).toEqual({
    conversationId: 'saved-chat',
    userMessageId: null,
  })
  const guest = 'guest_turn_' + 'a'.repeat(32)
  const guestStart = { ...start, data: { user_message_id: guest } }
  expect(acknowledgedTurn(null, { ...guestStart, type: 'run.failed' })).toEqual(
    {
      conversationId: 'saved-chat',
      userMessageId: guest,
    }
  )
  expect(acknowledgedTurn(7, { ...guestStart, type: 'run.failed' })).toBeNull()
  expect(runIdentity(7, 'saved-chat', guest).parent_message_id).toBeNull()
})

it('keeps the reply render key and streamed content when completion adopts the server ID', () => {
  const id = localId('assistant')
  const reply = applyAssistantEvent(
    {
      id,
      renderKey: id,
      conversationId: 'saved-chat',
      role: 'assistant',
      status: 'streaming',
      blocks: [],
    },
    { ...start, type: 'content.delta', data: { delta: 'answer' } }
  )
  expect(
    applyAssistantEvent(reply, {
      ...start,
      type: 'message.completed',
      data: {},
    })
  ).toMatchObject({
    id: 'reply',
    renderKey: id,
    status: 'completed',
    blocks: [{ type: 'text', text: 'answer' }],
  })
})
