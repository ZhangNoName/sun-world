import { act, renderHook, waitFor } from '@testing-library/react'

import * as api from '../api'
import { useAiChat } from './useAiChat'

vi.mock('../api')
const auth = vi.hoisted(() => ({ user: null as { id: number } | null }))
vi.mock('@/store/auth', () => ({
  useAuthStore: (select: (state: typeof auth) => unknown) => select(auth),
}))

const persona = {
  id: 'persona',
  name: 'first',
  description: null,
  instructions: 'prompt',
}
const skill = { ...persona, id: 'skill', kind: 'prompt' as const }
const profile = {
  id: 'profile',
  name: 'first',
  provider: 'deepseek' as const,
  base_url: 'https://example.test',
  model: 'model-1',
  is_default: true,
  has_api_key: true,
  created_at: '',
  updated_at: '',
}
function detail(...ids: string[]): api.AiConversationResponse {
  return {
    id: 'chat',
    title: 'first',
    created_at: '',
    updated_at: '',
    messages: ids.map((id, sequence) => ({
      id,
      sequence,
      conversation_id: 'chat',
      role: 'user',
      status: 'completed',
      created_at: '',
      updated_at: '',
      blocks: [{ type: 'text', format: 'markdown', text: id }],
    })),
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  auth.user = { id: 7 }
  vi.mocked(api.fetchAiProviders).mockResolvedValue([])
  vi.mocked(api.fetchAiConversations).mockResolvedValue([])
  vi.mocked(api.fetchAiProviderProfiles).mockResolvedValue([])
  vi.mocked(api.fetchAiPersonas).mockResolvedValue([])
  vi.mocked(api.fetchAiSkills).mockResolvedValue([])
  vi.mocked(api.fetchAiConversation).mockResolvedValue(detail())
})

it('keeps a signed-out workspace free of delayed provider, persona and skill saves', async () => {
  const release = Promise.withResolvers<void>()
  vi.mocked(api.saveAiProviderProfile).mockImplementation(async () => {
    await release.promise
    return profile
  })
  vi.mocked(api.createAiPersona).mockImplementation(async () => {
    await release.promise
    return persona
  })
  vi.mocked(api.createAiSkill).mockImplementation(async () => {
    await release.promise
    return skill
  })
  const { result, rerender } = renderHook(useAiChat)
  await act(async () => undefined)
  const writes = Promise.all([
    result.current.saveProvider({
      provider: 'deepseek',
      name: 'first',
      baseUrl: profile.base_url,
      model: profile.model,
      isDefault: true,
    }),
    result.current.savePersona({
      name: persona.name,
      instructions: persona.instructions,
    }),
    result.current.saveSkill({
      name: skill.name,
      instructions: skill.instructions,
      kind: 'prompt',
    }),
  ])
  auth.user = null
  rerender()
  await act(async () => {
    release.resolve()
    expect(await writes).toEqual([undefined, persona, skill])
  })
  expect(result.current).toMatchObject({
    accountKey: null,
    providerProfiles: [],
    personas: [],
    skills: [],
    capabilityStatus: 'guest',
  })
})

it('keeps selections of the next account when old deletes complete', async () => {
  const release = Promise.withResolvers<void>()
  vi.mocked(api.deleteAiPersona).mockImplementation(async () => {
    await release.promise
    return null
  })
  vi.mocked(api.deleteAiSkill).mockImplementation(async () => {
    await release.promise
    return null
  })
  vi.mocked(api.fetchAiPersonas).mockResolvedValue([persona])
  vi.mocked(api.fetchAiSkills).mockResolvedValue([skill])
  const { result, rerender } = renderHook(useAiChat)
  await act(async () => undefined)
  const writes = Promise.all([
    result.current.removePersona(persona.id),
    result.current.removeSkill(skill.id),
  ])
  auth.user = { id: 8 }
  rerender()
  await act(async () => undefined)
  act(() => {
    result.current.selectPersona(persona.id)
    result.current.toggleSkill(skill.id)
  })
  await act(async () => {
    release.resolve()
    await writes
  })
  expect(result.current).toMatchObject({
    accountKey: 8,
    personas: [persona],
    skills: [skill],
    selectedPersonaId: persona.id,
    selectedSkillIds: [skill.id],
  })
})

function replies(...ids: string[]): api.AiConversationResponse {
  const chat = detail(...ids)
  return {
    ...chat,
    messages: chat.messages?.map((message) => ({
      ...message,
      role: 'assistant',
    })),
  }
}

it('rolls feedback back per reply and allows retry without changing the chat state', async () => {
  vi.mocked(api.fetchAiConversation).mockResolvedValue(
    replies('first', 'second')
  )
  vi.mocked(api.updateAiFeedback)
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('current failure'))
    .mockResolvedValueOnce(null)
  const { result } = renderHook(useAiChat)
  await act(async () => result.current.selectConversation('chat'))
  await act(async () => result.current.setFeedback('first', 'dislike'))
  await act(async () => result.current.setFeedback('first', 'like'))
  expect(result.current.runState).toEqual({ status: 'idle' })
  expect(result.current.messages[0]).toMatchObject({
    feedback: 'dislike',
    feedbackError: true,
  })
  expect(result.current.messages[1].feedbackError).toBeUndefined()
  await act(async () => result.current.setFeedback('first', 'like'))
  expect(result.current.messages[0]).toMatchObject({
    feedback: 'like',
    feedbackError: false,
  })
  expect(api.updateAiFeedback).toHaveBeenCalledTimes(3)
})

it('keeps a later feedback choice when an older write fails, even while another reply is streaming', async () => {
  const pending = Promise.withResolvers<null>()
  const run = Promise.withResolvers<void>()
  vi.mocked(api.streamAiRun).mockReturnValue(run.promise)
  vi.mocked(api.fetchAiConversation).mockResolvedValue(
    replies('first', 'second')
  )
  vi.mocked(api.updateAiFeedback)
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new Error('second reply failed'))
    .mockResolvedValueOnce(null)
  const { result } = renderHook(useAiChat)
  await act(async () => result.current.selectConversation('chat'))
  act(() => result.current.setFeedback('first', 'like'))
  act(() => result.current.setFeedback('first', 'dislike'))
  act(() => {
    void result.current.sendMessage({
      markdown: 'next',
      modelId: 'model:qwen',
      files: [],
    })
  })
  await act(async () => result.current.setFeedback('second', 'like'))
  expect(result.current.messages[0].feedback).toBe('dislike')
  expect(result.current.messages[1]).toMatchObject({
    feedback: null,
    feedbackError: true,
  })
  await act(async () => pending.reject(new Error('late failure')))
  expect(api.updateAiFeedback).toHaveBeenLastCalledWith('first', 'dislike')
  expect(result.current.messages[0]).toMatchObject({
    feedback: 'dislike',
    feedbackError: false,
  })
  expect(result.current.runState.status).toBe('running')
  await act(async () => run.resolve())
})

it('preserves the most recent click even if the user returns to a pending selection', async () => {
  const pending = Promise.withResolvers<null>()
  vi.mocked(api.fetchAiConversation).mockResolvedValue(replies('first'))
  vi.mocked(api.updateAiFeedback)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(null)
  const { result } = renderHook(useAiChat)
  await act(async () => result.current.selectConversation('chat'))
  act(() => result.current.setFeedback('first', 'like'))
  act(() => result.current.setFeedback('first', 'none'))
  act(() => result.current.setFeedback('first', 'like'))
  await act(async () => pending.reject(new Error('first click failed')))
  expect(api.updateAiFeedback).toHaveBeenCalledTimes(2)
  expect(result.current.messages[0]).toMatchObject({
    feedback: 'like',
    feedbackError: false,
  })
})

it('keeps late feedback failures out of the next conversation', async () => {
  const pending = Promise.withResolvers<null>()
  vi.mocked(api.fetchAiConversation)
    .mockResolvedValueOnce(replies('reply-one'))
    .mockResolvedValueOnce(replies('reply-two'))
  vi.mocked(api.updateAiFeedback)
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new Error('current failure'))
  const { result } = renderHook(useAiChat)
  await act(async () => result.current.selectConversation('first'))
  act(() => result.current.setFeedback('reply-one', 'like'))
  await act(async () => result.current.selectConversation('other'))
  await act(async () => pending.reject(new Error('old failure')))
  expect(result.current.runState).toEqual({ status: 'idle' })
  expect(result.current.messages[0].feedbackError).toBeUndefined()
  await act(async () => result.current.setFeedback('reply-two', 'like'))
  expect(result.current.runState).toEqual({ status: 'idle' })
  expect(result.current.messages[0]).toMatchObject({
    feedback: null,
    feedbackError: true,
  })
})

it('keeps an acknowledged edit when a stale history request returns during regeneration', async () => {
  const stale = Promise.withResolvers<api.AiConversationResponse>()
  const run = Promise.withResolvers<void>()
  vi.mocked(api.fetchAiConversation)
    .mockResolvedValueOnce(detail('target', 'later'))
    .mockReturnValueOnce(stale.promise)
  vi.mocked(api.streamAiRun).mockImplementationOnce(
    async (_payload, options) => {
      options.onEvent({
        version: '1',
        type: 'run.started',
        sequence: 0,
        event_id: 'start',
        message_id: 'assistant',
        conversation_id: 'chat',
        created_at: '',
        data: { user_message_id: 'target' },
      })
      return run.promise
    }
  )
  const { result } = renderHook(useAiChat)
  await act(async () => result.current.selectConversation('chat'))
  act(() => result.current.selectConversation('chat'))
  let edit: Promise<void>
  act(() => {
    edit = result.current.editMessage('target', 'edited')
  })
  await act(async () => stale.resolve(detail('earlier', 'target', 'later')))
  await act(async () => {
    run.resolve()
    await edit
  })
  expect(api.updateAiMessage).not.toHaveBeenCalled()
  expect(api.streamAiRun).toHaveBeenCalledWith(
    expect.objectContaining({ parent_message_id: 'target' }),
    expect.anything()
  )
  expect(
    result.current.messages.filter((item) => item.role === 'user')
  ).toMatchObject([{ id: 'target', blocks: [{ text: 'edited' }] }])
})

it('retries the original early edit with its exact request after a busy response', async () => {
  vi.mocked(api.fetchAiConversation).mockResolvedValue({
    ...detail('first', 'middle', 'last'),
    history_revision: 23,
  })
  vi.mocked(api.fetchAiPersonas).mockResolvedValue([persona])
  vi.mocked(api.fetchAiSkills).mockResolvedValue([skill])
  vi.mocked(api.streamAiRun).mockImplementation(async (_payload, options) => {
    options.onEvent({
      version: '1',
      event_id: 'busy',
      sequence: 0,
      type: 'run.failed',
      conversation_id: 'chat',
      message_id: 'pending',
      created_at: '',
      data: { code: 'AI_CONVERSATION_BUSY', retryable: true },
    })
  })
  const { result } = renderHook(useAiChat)
  await act(async () => result.current.selectConversation('chat'))
  act(() => {
    result.current.selectPersona(persona.id)
    result.current.toggleSkill(skill.id)
  })
  await act(() => result.current.editMessage('first', 'replacement'))
  expect(result.current.messages.map((m) => m.id)).toEqual([
    'first',
    'middle',
    'last',
  ])
  act(() => {
    result.current.selectPersona(null)
    result.current.toggleSkill(skill.id)
  })
  await act(async () => result.current.retryLast())
  const [first, retry] = vi
    .mocked(api.streamAiRun)
    .mock.calls.map(([request]) => request)
  expect(retry).toEqual(first)
  expect(retry).toMatchObject({
    expected_history_revision: 23,
    conversation_id: 'chat',
    parent_message_id: 'first',
    message: 'replacement',
    persona_id: persona.id,
    skill_ids: [skill.id],
  })
})

it.each(['stop', 'lost completion'])(
  'reconciles committed history after %s',
  async (reason) => {
    const current = detail('first', 'old')
    const persisted = detail('first', 'receipt')
    persisted.messages![0].blocks[0] = {
      type: 'text',
      text: 'edited',
      format: 'markdown',
    }
    persisted.messages![1].role = 'assistant'
    vi.mocked(api.fetchAiConversation)
      .mockResolvedValueOnce(current)
      .mockResolvedValueOnce({ ...current, history_pending: true })
      .mockResolvedValueOnce(persisted)
    const gate = Promise.withResolvers<void>()
    vi.mocked(api.streamAiRun).mockImplementationOnce(
      async (_payload, options) => {
        options.onEvent({
          version: '1',
          event_id: 'started',
          sequence: 0,
          type: 'run.started',
          conversation_id: 'chat',
          message_id: 'receipt',
          created_at: '',
          data: { user_message_id: 'first', edit_pending: true },
        })
        await gate.promise
      }
    )
    const { result } = renderHook(useAiChat)
    await act(async () => result.current.selectConversation('chat'))
    let edit: Promise<void>
    act(() => {
      edit = result.current.editMessage('first', 'edited')
    })
    if (reason === 'stop') act(() => result.current.stop())
    await act(async () => {
      gate.resolve()
      await edit
    })
    expect(result.current.messages.map((m) => m.id)).toEqual(['first', 'old'])
    await waitFor(() => expect(result.current.messages[1]?.id).toBe('receipt'))
    expect(result.current.messages.map((m) => m.id)).toEqual([
      'first',
      'receipt',
    ])
    expect(result.current.runState.status).toBe('idle')
  }
)

it.each(['navigate', 'unmount', 'new turn'])(
  'cancels pending edit reconciliation on %s',
  async (action) => {
    const late = Promise.withResolvers<api.AiConversationResponse>()
    vi.mocked(api.fetchAiConversation)
      .mockResolvedValueOnce(detail('target'))
      .mockReturnValueOnce(late.promise)
    vi.mocked(api.streamAiRun).mockResolvedValue(undefined)
    const { result, unmount } = renderHook(useAiChat)
    await act(async () => result.current.selectConversation('chat'))
    await act(async () => result.current.editMessage('target', 'edited'))
    const check = vi.mocked(api.fetchAiConversation).mock.calls[1][1]
    expect(check?.aborted).toBe(false)
    if (action === 'unmount') unmount()
    else if (action === 'navigate')
      act(() => result.current.startConversation())
    else
      await act(() =>
        result.current.sendMessage({
          markdown: 'new turn',
          files: [],
          modelId: '',
        })
      )
    expect(check?.aborted).toBe(true)
    await act(async () =>
      late.resolve({ ...detail('stale'), history_pending: true })
    )
    expect(api.fetchAiConversation).toHaveBeenCalledTimes(2)
  }
)

it('resends an unacknowledged ordinary turn after consecutive failures', async () => {
  vi.mocked(api.fetchAiConversation).mockResolvedValue(detail('saved'))
  vi.mocked(api.streamAiRun).mockRejectedValue(new Error('offline'))
  const { result } = renderHook(useAiChat)
  await act(async () => result.current.selectConversation('chat'))
  await act(async () =>
    result.current.sendMessage({ markdown: 'question', modelId: '', files: [] })
  )
  await act(async () => result.current.retryLast())
  await act(async () => result.current.retryLast())
  const calls = vi
    .mocked(api.streamAiRun)
    .mock.calls.map(([payload]) => payload)
  expect(calls).toHaveLength(3)
  expect(calls[0]).toMatchObject({
    message: 'question',
    parent_message_id: null,
    client_turn_id: expect.stringMatching(/^msg_[0-9a-f]{32}$/),
  })
  expect(calls[1]).toEqual(calls[0])
  expect(calls[2]).toEqual(calls[0])
  expect(result.current.messages.map((item) => item.role)).toEqual([
    'user',
    'user',
    'assistant',
  ])
})

it('continues polling when reopening a conversation during a pending commit', async () => {
  vi.mocked(api.fetchAiConversation)
    .mockResolvedValueOnce(detail('target', 'old'))
    .mockResolvedValueOnce(detail())
    .mockResolvedValueOnce({
      ...detail('target', 'old'),
      history_pending: true,
    })
    .mockResolvedValueOnce(detail('target', 'committed'))
  const { result } = renderHook(useAiChat)
  await act(async () => result.current.selectConversation('chat'))
  await act(async () => result.current.selectConversation('other'))
  await act(async () => result.current.selectConversation('chat'))
  expect(result.current.messages[1].id).toBe('old')
  await waitFor(() => expect(result.current.messages[1].id).toBe('committed'))
})

it('keeps the visible revision when a send fails after saving its question on newer history', async () => {
  const readback = Promise.withResolvers<api.AiConversationResponse>()
  vi.mocked(api.fetchAiConversation)
    .mockResolvedValueOnce({ ...detail('target', 'old'), history_revision: 2 })
    .mockReturnValueOnce(readback.promise)
  const stream = vi.mocked(api.streamAiRun)
  stream.mockImplementationOnce(async (_payload, options) => {
    options.onEvent({
      version: '1',
      event_id: 'failed',
      sequence: 0,
      type: 'run.failed',
      conversation_id: 'chat',
      message_id: 'pending',
      created_at: '',
      data: {
        user_message_id: 'saved',
        history_revision: 5,
        code: 'AI_STORAGE_UNAVAILABLE',
        retryable: true,
      },
    })
  })
  const { result } = renderHook(useAiChat)
  await act(async () => result.current.selectConversation('chat'))
  await act(async () =>
    result.current.sendMessage({ markdown: 'followup', modelId: '', files: [] })
  )
  await act(async () =>
    result.current.editMessage('target', 'edit from old view')
  )
  expect(stream.mock.calls[1][0].expected_history_revision).toBe(2)
  await act(async () => readback.resolve(detail()))
})

it('keeps observing a normal generation beyond the edit recovery window', async () => {
  vi.useFakeTimers()
  try {
    const begin = Date.now()
    vi.mocked(api.fetchAiConversation).mockImplementation(async () =>
      Date.now() - begin < 15000
        ? { ...detail('target', 'old'), history_pending: true }
        : detail('target', 'committed')
    )
    const { result } = renderHook(useAiChat)
    await act(async () => result.current.selectConversation('chat'))
    await act(async () => vi.advanceTimersByTimeAsync(20000))
    expect(result.current.messages[1].id).toBe('committed')
    expect(result.current.runState.status).toBe('idle')
  } finally {
    vi.useRealTimers()
  }
})

it('recognizes a committed edit even after losing every stream event', async () => {
  const fetchHistory = vi.mocked(api.fetchAiConversation)
  const readback = Promise.withResolvers<api.AiConversationResponse>()
  fetchHistory
    .mockResolvedValueOnce(detail('target', 'old'))
    .mockReturnValueOnce(readback.promise)
  const stream = vi
    .mocked(api.streamAiRun)
    .mockRejectedValue(new Error('connection lost'))
  const { result } = renderHook(useAiChat)
  await act(async () => result.current.selectConversation('chat'))
  await act(async () => result.current.editMessage('target', 'new question'))
  const receipt = stream.mock.calls[0][0].client_reply_id
  expect(receipt).toMatch(/^msg_[0-9a-f]{32}$/)
  await act(async () => result.current.retryLast())
  expect(stream).toHaveBeenCalledTimes(1)
  await act(async () => readback.resolve(detail('target', receipt!)))
  expect(result.current.runState).toEqual({ status: 'idle' })
  await act(async () => result.current.retryLast())
  expect(stream).toHaveBeenCalledTimes(1)
})

it('never truncates a transcript for edits or retries while archiving it', async () => {
  const pending =
    Promise.withResolvers<
      Awaited<ReturnType<typeof api.updateAiConversation>>
    >()
  vi.mocked(api.updateAiConversation).mockReturnValueOnce(pending.promise)
  const saved = detail('question', 'reply', 'later')!
  saved.messages![1].role = 'assistant'
  vi.mocked(api.fetchAiConversation).mockResolvedValueOnce({
    ...saved,
    history_revision: 3,
  })
  const { result } = renderHook(useAiChat)
  await act(async () => result.current.selectConversation('chat'))
  const original = result.current.messages
  let writing: Promise<void>
  act(() => {
    writing = result.current.historyControls!.onManage('chat', 'archive')
  })
  expect(result.current.historyControls?.disabled).toBe(true)
  await act(async () => {
    await result.current.editMessage('question', 'changed')
    await result.current.regenerate('reply')
    await result.current.retryLast()
  })
  expect(api.streamAiRun).not.toHaveBeenCalled()
  expect(result.current.messages).toEqual(original)
  await act(async () => {
    pending.resolve({
      id: 'chat',
      title: 'first',
      archived: true,
      history_revision: 4,
    })
    await writing
  })
  expect(result.current.historyControls?.disabled).toBe(false)
  expect(result.current.messages).toEqual(original)
})
