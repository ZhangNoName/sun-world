import { act, renderHook } from '@testing-library/react'
import type { AiJsonValue } from '@sun-world/contracts'

import {
  createAiPersona,
  createAiSkill,
  deleteAiPersona,
  deleteAiSkill,
  fetchAiConversation,
  fetchAiConversations,
  fetchAiPersonas,
  fetchAiProviderProfiles,
  fetchAiProviders,
  fetchAiSkills,
  streamAiRun,
  updateAiMessage,
  updateAiPersona,
  updateAiSkill,
} from '../api'
import { useAiChat } from './useAiChat'
import { useMetaphysicsAvailability } from './useMetaphysicsAvailability'

vi.mock('./useMetaphysicsAvailability', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useMetaphysicsAvailability')>()),
  useMetaphysicsAvailability: vi.fn(),
}))

vi.mock('../api', () => ({
  fetchAiConversation: vi.fn().mockResolvedValue(null),
  fetchAiConversations: vi.fn().mockResolvedValue([]),
  fetchAiPersonas: vi.fn().mockResolvedValue([]),
  fetchAiProviderProfiles: vi.fn().mockResolvedValue([]),
  fetchAiProviders: vi.fn().mockResolvedValue([]),
  fetchAiSkills: vi.fn().mockResolvedValue([]),
  createAiPersona: vi.fn(),
  updateAiPersona: vi.fn(),
  deleteAiPersona: vi.fn().mockResolvedValue(undefined),
  createAiSkill: vi.fn(),
  updateAiSkill: vi.fn(),
  deleteAiSkill: vi.fn().mockResolvedValue(undefined),
  streamAiRun: vi.fn(),
  updateAiFeedback: vi.fn().mockResolvedValue(undefined),
  updateAiMessage: vi.fn(),
  saveAiProviderProfile: vi.fn(),
}))

const authState = vi.hoisted(() => ({ user: null as null | { id: number } }))

vi.mock('@/store/auth', () => ({
  useAuthStore: (selector: (state: typeof authState) => unknown) =>
    selector(authState),
}))

const stream = vi.mocked(streamAiRun)
const providers = vi.mocked(fetchAiProviders)
const profiles = vi.mocked(fetchAiProviderProfiles)
const conversations = vi.mocked(fetchAiConversations)
const personas = vi.mocked(fetchAiPersonas)
const skills = vi.mocked(fetchAiSkills)
const createPersona = vi.mocked(createAiPersona)
const updatePersona = vi.mocked(updateAiPersona)
const deletePersona = vi.mocked(deleteAiPersona)
const createSkill = vi.mocked(createAiSkill)
const updateSkill = vi.mocked(updateAiSkill)
const deleteSkill = vi.mocked(deleteAiSkill)

const payload = (markdown: string) => ({
  markdown,
  files: [],
  modelId: 'model:deepseek',
})

function aiEvent(
  type:
    | 'run.started'
    | 'run.failed'
    | 'content.delta'
    | 'component.upsert'
    | 'message.completed',
  sequence: number,
  data: Record<string, AiJsonValue>
) {
  return {
    version: '1' as const,
    event_id: `evt-${sequence}`,
    type,
    conversation_id: 'guest-server',
    message_id: 'assistant-server',
    sequence,
    created_at: '2026-07-26T12:00:00Z',
    data,
  }
}

describe('useAiChat', () => {
  beforeEach(() => {
    vi.mocked(useMetaphysicsAvailability).mockReturnValue('available')
    authState.user = null
    providers.mockResolvedValue([])
    profiles.mockResolvedValue([])
    conversations.mockResolvedValue([])
    personas.mockResolvedValue([])
    skills.mockResolvedValue([])
    createPersona.mockReset()
    updatePersona.mockReset()
    deletePersona.mockReset().mockResolvedValue(null)
    createSkill.mockReset()
    updateSkill.mockReset()
    deleteSkill.mockReset().mockResolvedValue(null)
    stream.mockReset()
  })

  it('does not synthesize a provider before the API returns one', async () => {
    const { result } = renderHook(() => useAiChat())

    await act(async () => undefined)

    expect(result.current.providers).toEqual([])
  })

  it('keeps a blank local conversation active while appending authenticated history', async () => {
    authState.user = { id: 7 }
    conversations.mockResolvedValueOnce([
      {
        id: 'user-7-chat',
        title: 'Private chat',
        created_at: '2026-08-09T00:00:00Z',
        updated_at: '2026-08-09T00:00:00Z',
      },
    ])
    const { result, rerender } = renderHook(() => useAiChat())
    await act(async () => undefined)
    const user7LocalId = result.current.activeConversationId

    expect(user7LocalId).toContain('-local-')
    expect(result.current.conversations.map((item) => item.id)).toEqual([
      user7LocalId,
      'user-7-chat',
    ])
    expect(result.current.messages).toEqual([])

    authState.user = { id: 8 }
    conversations.mockResolvedValueOnce([])
    rerender()
    await act(async () => undefined)

    expect(result.current.conversations).toHaveLength(1)
    expect(result.current.activeConversationId).not.toBe(user7LocalId)
    expect(result.current.conversations[0]?.id).toBe(
      result.current.activeConversationId
    )
    expect(result.current.messages).toEqual([])
  })

  it('reuses the active blank local conversation instead of inserting another', async () => {
    const { result } = renderHook(() => useAiChat())
    await act(async () => undefined)
    const existingId = result.current.activeConversationId
    let returnedId: string | undefined

    act(() => {
      returnedId = result.current.startConversation()?.id
    })

    expect(returnedId).toBe(existingId)
    expect(result.current.activeConversationId).toBe(existingId)
    expect(result.current.conversations).toHaveLength(1)
  })

  it('aborts a running stream before starting a new conversation', async () => {
    let signal: AbortSignal | undefined
    stream.mockImplementation(
      async (_payload, options) =>
        new Promise<void>((resolve) => {
          signal = options.signal
          options.signal?.addEventListener('abort', () => resolve())
        })
    )
    const { result } = renderHook(() => useAiChat())
    const previousId = result.current.activeConversationId
    let pending!: Promise<void>

    act(() => {
      pending = result.current.sendMessage(payload('继续生成'))
    })
    act(() => {
      result.current.startConversation()
    })

    expect(signal?.aborted).toBe(true)
    expect(result.current.activeConversationId).not.toBe(previousId)
    expect(result.current.messages).toEqual([])

    await act(async () => pending)
  })

  it('sends the local conversation id for an anonymous run', async () => {
    stream.mockImplementation(async (_payload, options) => {
      options.onEvent(aiEvent('run.started', 0, {}))
      options.onEvent(
        aiEvent('message.completed', 1, {
          blocks: [{ type: 'text', text: 'answer', format: 'markdown' }],
        })
      )
    })
    const { result } = renderHook(() => useAiChat())
    const localConversationId = result.current.activeConversationId

    await act(() => result.current.sendMessage(payload('hello')))

    expect(stream.mock.calls[0]?.[0]).toMatchObject({
      conversation_id: localConversationId,
      model_id: null,
      provider_profile_id: null,
      reasoning_effort: 'medium',
    })
  })

  it('only shows the fixed visitor model and refetches the catalog after sign-in', async () => {
    providers.mockResolvedValue([
      {
        id: 'openai-guest',
        name: 'OpenAI',
        default_model: 'gpt-6.1-sol',
        is_default: true,
      },
      {
        id: 'deepseek',
        name: 'DeepSeek',
        default_model: 'deepseek-chat',
        is_default: false,
      },
    ])
    const { result, rerender } = renderHook(() => useAiChat())
    await act(async () => undefined)
    expect(result.current.providers.map((item) => item.id)).toEqual([
      'openai-guest',
    ])
    stream.mockResolvedValue(undefined)
    act(() => result.current.setReasoningEffort('high'))
    await act(() =>
      result.current.sendMessage({
        ...payload('使用高思考'),
        modelId: 'model:openai-guest',
      })
    )
    expect(stream.mock.calls[0]?.[0]).toMatchObject({
      model_id: 'openai-guest',
      reasoning_effort: 'high',
    })
    authState.user = { id: 7 }
    providers.mockResolvedValueOnce([
      { id: 'deepseek', name: 'DeepSeek', is_default: true },
    ])
    rerender()
    await act(async () => undefined)
    expect(result.current.providers.map((item) => item.id)).toEqual([
      'deepseek',
    ])
  })

  it('sends an account catalog model independently from personal profiles', async () => {
    authState.user = { id: 7 }
    providers.mockResolvedValue([
      {
        id: 'legacy-chat',
        name: 'Legacy Chat',
        default_model: 'legacy-chat',
        is_default: false,
      },
      {
        id: 'qwen38-27b',
        name: 'Qwen 38 27B',
        default_model: 'qwen38_27b',
        is_default: true,
      },
    ])
    stream.mockResolvedValue(undefined)
    const { result } = renderHook(() => useAiChat())
    await act(async () => undefined)

    await act(() =>
      result.current.sendMessage({
        markdown: 'public model question',
        files: [],
        modelId: 'model:qwen38-27b',
      })
    )

    expect(result.current.providers[1]?.isDefault).toBe(true)
    expect(stream.mock.calls[0]?.[0]).toMatchObject({
      model_id: 'qwen38-27b',
      provider_profile_id: null,
    })
  })

  it('maps versioned stream events into reply blocks and metrics', async () => {
    stream.mockImplementation(async (_payload, options) => {
      options.onEvent(aiEvent('run.started', 0, {}))
      options.onEvent(
        aiEvent('content.delta', 1, { reasoning_summary_part: '初步整理' })
      )
      options.onEvent(aiEvent('content.delta', 2, { delta: '你好' }))
      options.onEvent(
        aiEvent('message.completed', 3, {
          blocks: [{ type: 'text', text: '你好', format: 'markdown' }],
          reasoning_summary: '整理思路后的摘要',
          duration_ms: 2400,
          usage: { input_tokens: 82, output_tokens: 44, total_tokens: 126 },
        })
      )
    })
    const { result } = renderHook(() => useAiChat())

    await act(() => result.current.sendMessage(payload('   ')))
    expect(stream).not.toHaveBeenCalled()

    await act(() => result.current.sendMessage(payload('介绍太阳系')))
    expect(result.current.messages).toMatchObject([
      {
        role: 'user',
        blocks: [{ type: 'text', text: '介绍太阳系' }],
        createdAt: expect.any(String),
      },
      {
        role: 'assistant',
        blocks: [{ type: 'text', text: '你好', format: 'markdown' }],
        status: 'completed',
        createdAt: '2026-07-26T12:00:00Z',
        reasoningSummary: '整理思路后的摘要',
        metrics: {
          durationMs: 2400,
          tokenUsage: { inputTokens: 82, outputTokens: 44, totalTokens: 126 },
        },
      },
    ])
    expect(result.current.runState).toEqual({ status: 'idle' })
  })

  it('aborts the active versioned stream without showing an error', async () => {
    let signal: AbortSignal | undefined
    stream.mockImplementation(
      async (_payload, options) =>
        new Promise<void>((resolve) => {
          signal = options.signal
          signal?.addEventListener('abort', () => resolve())
        })
    )
    const { result } = renderHook(() => useAiChat())
    let pending: Promise<void>

    act(() => {
      pending = result.current.sendMessage(payload('停止测试'))
    })
    await act(async () => result.current.stop())
    expect(signal?.aborted).toBe(true)
    await act(async () => pending)
    expect(result.current.runState).toEqual({ status: 'idle' })
    expect(result.current.messages.at(-1)?.status).toBe('interrupted')
  })

  it('rejects duplicate sends in the same render and ignores late events after stop', async () => {
    let finish!: () => void
    let callbacks!: Parameters<typeof streamAiRun>[1]
    stream.mockImplementation((_payload, options) => {
      callbacks = options
      return new Promise<void>((resolve) => {
        finish = resolve
      })
    })
    const { result } = renderHook(() => useAiChat())
    let pending!: Promise<void>
    act(() => {
      pending = result.current.sendMessage(payload('first'))
      void result.current.sendMessage(payload('duplicate'))
    })
    expect(stream).toHaveBeenCalledTimes(1)
    act(() => result.current.stop())
    expect(result.current.runState.status).toBe('idle')
    expect(result.current.messages.at(-1)?.status).toBe('interrupted')
    act(() =>
      callbacks.onEvent(aiEvent('content.delta', 1, { delta: 'too late' }))
    )
    expect(result.current.messages.at(-1)?.blocks).toEqual([])
    await act(async () => {
      finish()
      await pending
    })
  })

  it('does not let a cancelled request clear the next run state', async () => {
    const finishes: Array<() => void> = []
    stream.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishes.push(resolve)
        })
    )
    const { result } = renderHook(() => useAiChat())
    let first!: Promise<void>
    let second!: Promise<void>
    act(() => {
      first = result.current.sendMessage(payload('first'))
    })
    act(() => {
      result.current.startConversation()
    })
    act(() => {
      second = result.current.sendMessage(payload('second'))
    })
    await act(async () => {
      finishes[0]()
      await first
    })
    expect(result.current.runState.status).toBe('running')
    expect(result.current.messages[0]?.blocks).toMatchObject([
      { text: 'second' },
    ])
    act(() => result.current.stop())
    await act(async () => {
      finishes[1]()
      await second
    })
  })

  it('preserves structured blocks when more text arrives', async () => {
    const link = {
      type: 'link',
      url: 'https://sunworld.site',
      label: 'Sun World',
    }
    stream.mockImplementation(async (_payload, options) => {
      options.onEvent(aiEvent('content.delta', 0, { delta: 'hello' }))
      options.onEvent(aiEvent('component.upsert', 1, { block: link }))
      options.onEvent(aiEvent('content.delta', 2, { delta: ' world' }))
      options.onEvent(aiEvent('message.completed', 3, {}))
    })
    const { result } = renderHook(() => useAiChat())
    await act(() => result.current.sendMessage(payload('question')))
    expect(result.current.messages.at(-1)?.blocks).toEqual([
      { type: 'text', text: 'hello world', format: 'markdown' },
      link,
    ])
  })

  it('keeps protocol errors terminal instead of replacing them with interruption', async () => {
    stream.mockImplementation(async (_payload, options) => {
      options.onProtocolError?.(new Error('协议无效'))
      options.onEvent(aiEvent('message.completed', 1, {}))
    })
    const { result } = renderHook(() => useAiChat())
    await act(() => result.current.sendMessage(payload('question')))
    expect(result.current.runState).toMatchObject({
      status: 'error',
      code: 'AI_PROTOCOL_UNSUPPORTED',
    })
    expect(result.current.messages.at(-1)?.status).toBe('failed')
  })

  it('ignores history errors after switching away', async () => {
    authState.user = { id: 7 }
    let fail!: (error: Error) => void
    vi.mocked(fetchAiConversation).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject
        })
    )
    const { result } = renderHook(() => useAiChat())
    await act(async () => undefined)
    act(() => result.current.selectConversation('saved-chat'))
    act(() => result.current.startConversation())
    await act(async () => {
      fail(new Error('old request failed'))
    })
    expect(result.current.runState.status).toBe('idle')
    expect(result.current.messages).toEqual([])
  })

  it('regenerates an answer without duplicating the source user message', async () => {
    stream.mockImplementation(async (_payload, options) => {
      options.onEvent(aiEvent('run.started', 0, {}))
      options.onEvent(
        aiEvent('message.completed', 1, {
          blocks: [{ type: 'text', text: 'answer', format: 'markdown' }],
        })
      )
    })
    const { result } = renderHook(() => useAiChat())

    await act(() => result.current.sendMessage(payload('question')))
    await act(() => result.current.regenerate('assistant-server'))

    expect(result.current.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
    ])
    expect(stream).toHaveBeenCalledTimes(2)
    expect(stream.mock.calls[1]?.[0].parent_message_id).toBeNull()
  })

  it('reuses the guest turn for edits and retries, and preserves the visible history when it expires', async () => {
    const guestId = 'guest_turn_' + '1'.repeat(32)
    stream.mockImplementation(async (request, options) => {
      options.onEvent(aiEvent('run.started', 0, { user_message_id: guestId }))
      options.onEvent(
        aiEvent('message.completed', 1, {
          blocks: [{ type: 'text', text: request.message, format: 'markdown' }],
        })
      )
    })
    const { result } = renderHook(() => useAiChat())
    await act(() =>
      result.current.sendMessage(payload('/观象 易经 7 7 7 7 7 7'))
    )
    const [source, answer] = result.current.messages
    expect(source.id).toBe(guestId)
    await act(() => result.current.regenerate(answer.id))
    await act(() =>
      result.current.editMessage(guestId, '/观象 易经 8 8 8 8 8 8')
    )
    for (const [request] of stream.mock.calls.slice(1)) {
      expect(request).toMatchObject({
        conversation_id: 'guest-server',
        parent_message_id: guestId,
      })
    }
    const current = result.current.messages
    expect(current).toHaveLength(2)
    expect(current[0].renderKey).toBe(source.renderKey)
    expect(current[1].blocks[0]).toMatchObject({
      text: '/观象 易经 8 8 8 8 8 8',
    })
    stream.mockImplementationOnce(async (_request, options) => {
      options.onEvent(
        aiEvent('run.failed', 0, { code: 'AI_GUEST_TURN_UNAVAILABLE' })
      )
    })
    await act(() => result.current.editMessage(guestId, 'expired edit'))
    expect(result.current.messages).toEqual(current)
    expect(result.current.runState).toMatchObject({
      status: 'error',
      code: 'AI_GUEST_TURN_UNAVAILABLE',
    })
    expect(updateAiMessage).not.toHaveBeenCalledWith(guestId, expect.anything())
  })

  it('edits and regenerates a just-saved user turn without loading history', async () => {
    authState.user = { id: 7 }
    stream.mockImplementation(async (_payload, options) => {
      options.onEvent(
        aiEvent('run.started', 0, { user_message_id: 'saved-user' })
      )
      options.onEvent(aiEvent('message.completed', 1, {}))
    })
    const { result } = renderHook(() => useAiChat())
    await act(() => result.current.sendMessage(payload('original')))
    const [user, assistant] = result.current.messages
    expect(user.id).toBe('saved-user')
    await act(() => result.current.regenerate(assistant.id))
    await act(() =>
      result.current.editMessage(result.current.messages[0].id, 'edited')
    )
    expect(updateAiMessage).not.toHaveBeenCalled()
    for (const [request] of stream.mock.calls.slice(1)) {
      expect(request).toMatchObject({
        conversation_id: 'guest-server',
        parent_message_id: 'saved-user',
      })
    }
    expect(stream.mock.calls.map(([request]) => request.message)).toEqual([
      'original',
      'original',
      'edited',
    ])
    expect(result.current.messages.map(({ id }) => id)).toEqual([
      'saved-user',
      'assistant-server',
    ])
  })

  it('adopts the saved user turn on a failure before the provider starts', async () => {
    authState.user = { id: 7 }
    stream.mockImplementationOnce(async (_request, options) => {
      options.onEvent(
        aiEvent('run.failed', 0, { user_message_id: 'saved-user' })
      )
    })
    const { result } = renderHook(() => useAiChat())
    await act(() => result.current.sendMessage(payload('first')))
    expect(result.current.activeConversationId).toBe('guest-server')
    expect(result.current.messages[0].id).toBe('saved-user')
    await act(() => result.current.regenerate(result.current.messages[1].id))
    expect(stream.mock.calls[1]?.[0].parent_message_id).toBe('saved-user')
  })

  it('adopts the persistent conversation id before the next authenticated turn', async () => {
    authState.user = { id: 7 }
    stream.mockImplementation(async (_payload, options) => {
      options.onEvent(aiEvent('run.started', 0, {}))
      options.onEvent(
        aiEvent('message.completed', 1, {
          blocks: [{ type: 'text', text: 'answer', format: 'markdown' }],
        })
      )
    })
    const { result } = renderHook(() => useAiChat())

    await act(() => result.current.sendMessage(payload('first turn')))
    expect(stream.mock.calls[0]?.[0].conversation_id).toBeUndefined()
    expect(result.current.activeConversationId).toBe('guest-server')
    expect(result.current.conversations[0]?.id).toBe('guest-server')

    await act(() => result.current.sendMessage(payload('second turn')))
    expect(stream.mock.calls[1]?.[0].conversation_id).toBe('guest-server')
  })

  it('maps a selected saved model profile to provider_profile_id', async () => {
    authState.user = { id: 7 }
    profiles.mockResolvedValue([
      {
        id: 'profile-7',
        provider: 'deepseek',
        name: 'Reasoner',
        base_url: 'https://api.deepseek.com',
        model: 'deepseek-reasoner',
        is_default: true,
        has_api_key: true,
        api_key_hint: null,
        created_at: '2026-07-31T00:00:00Z',
        updated_at: '2026-07-31T00:00:00Z',
      },
    ])
    stream.mockResolvedValue(undefined)
    const { result } = renderHook(() => useAiChat())
    await act(async () => undefined)

    await act(() =>
      result.current.sendMessage({
        markdown: 'profile question',
        files: [],
        modelId: 'profile:profile-7',
      })
    )
    expect(stream.mock.calls[0]?.[0].provider_profile_id).toBe('profile-7')
    expect(stream.mock.calls[0]?.[0].model_id).toBeNull()
  })

  it('uses each chosen model for edits and regeneration, preserving the failed request on retry', async () => {
    authState.user = { id: 7 }
    profiles.mockResolvedValue([
      {
        id: 'private',
        name: '个人默认模型',
        provider: 'deepseek',
        base_url: 'https://example.test',
        model: 'private-model',
        is_default: true,
        has_api_key: true,
      },
    ])
    stream.mockImplementation(async (_request, { onEvent }) => {
      onEvent(
        aiEvent('run.started', 0, {
          user_message_id: 'saved-user',
          model: 'server-model',
        })
      )
      onEvent(aiEvent('message.completed', 1, {}))
    })
    const { result } = renderHook(() => useAiChat())
    await act(async () => undefined)
    await act(() =>
      result.current.sendMessage({
        ...payload('first'),
        modelId: 'model:public',
      })
    )
    expect(result.current.messages[1].model).toBe('server-model')
    await act(() => result.current.regenerate('assistant-server'))
    await act(() =>
      result.current.editMessage('saved-user', 'edited', 'model:public')
    )
    await act(() =>
      result.current.regenerate('assistant-server', 'profile:private')
    )
    await act(() =>
      result.current.editMessage(
        'saved-user',
        'edited again',
        'profile:private'
      )
    )
    stream.mockImplementationOnce(async (_request, { onEvent }) => {
      onEvent(
        aiEvent('run.failed', 0, {
          code: 'AI_PROVIDER_UNAVAILABLE',
          retryable: true,
        })
      )
    })
    await act(() =>
      result.current.regenerate('assistant-server', 'model:public')
    )
    expect(result.current.runState).toMatchObject({
      status: 'error',
      retryable: true,
    })
    await act(async () => result.current.retryLast())
    expect(
      stream.mock.calls.map(([request]) => [
        request.model_id,
        request.provider_profile_id,
      ])
    ).toEqual([
      ['public', null],
      ['public', null],
      ['public', null],
      [null, 'private'],
      [null, 'private'],
      ['public', null],
      ['public', null],
    ])
    expect(stream.mock.calls[6][0]).toEqual(stream.mock.calls[5][0])
    expect(result.current.runState.status).toBe('idle')
    const messages = result.current.messages
    await act(() => result.current.editMessage('saved-user', 'blocked', ''))
    await act(() => result.current.regenerate('assistant-server', ''))
    expect(result.current.messages).toBe(messages)
    expect(stream).toHaveBeenCalledTimes(7)
    expect(result.current.runState).toMatchObject({
      status: 'error',
      message: expect.stringContaining('请选择可用模型'),
    })
  })

  it('loads authenticated capabilities and sends the selected persona and skills', async () => {
    authState.user = { id: 7 }
    personas.mockResolvedValue([
      {
        id: 'persona-editor',
        name: '编辑教练',
        description: '先给结论',
        instructions: '先给结论，再解释原因。',
      },
    ])
    skills.mockResolvedValue([
      {
        id: 'skill-brief',
        name: '简洁回答',
        description: null,
        instructions: '控制在三点以内。',
        kind: 'prompt',
      },
      {
        id: 'skill-checklist',
        name: '检查清单',
        description: null,
        instructions: '最后给出检查清单。',
        kind: 'prompt',
      },
    ])
    stream.mockImplementation(async (_payload, options) => {
      options.onEvent(aiEvent('run.started', 0, {}))
      options.onEvent(
        aiEvent('message.completed', 1, {
          blocks: [{ type: 'text', text: 'answer', format: 'markdown' }],
        })
      )
    })
    const { result } = renderHook(() => useAiChat())
    await act(async () => undefined)

    act(() => result.current.selectPersona('persona-editor'))
    act(() => result.current.toggleSkill('skill-brief'))
    act(() => result.current.toggleSkill('skill-checklist'))
    await act(() => result.current.sendMessage(payload('使用我的配置')))

    expect(stream.mock.calls[0]?.[0]).toMatchObject({
      persona_id: 'persona-editor',
      skill_ids: ['skill-brief', 'skill-checklist'],
    })
  })

  it('keeps capabilities guest-only and does not load private CRUD for anonymous chat', async () => {
    stream.mockImplementation(async (_payload, options) => {
      options.onEvent(aiEvent('run.started', 0, {}))
      options.onEvent(
        aiEvent('message.completed', 1, {
          blocks: [{ type: 'text', text: 'guest answer', format: 'markdown' }],
        })
      )
    })
    const { result } = renderHook(() => useAiChat())
    await act(async () => undefined)

    expect(result.current.capabilityStatus).toBe('guest')
    expect(personas).not.toHaveBeenCalled()
    expect(skills).not.toHaveBeenCalled()

    await act(() => result.current.sendMessage(payload('游客继续聊天')))
    expect(stream.mock.calls[0]?.[0]).toMatchObject({
      persona_id: null,
      skill_ids: [],
    })
  })

  it('creates, updates, and deletes prompt-only persona and skill records', async () => {
    authState.user = { id: 7 }
    createPersona.mockResolvedValue({
      id: 'persona-1',
      name: '研究员',
      description: null,
      instructions: '列出证据。',
    })
    updatePersona.mockResolvedValue({
      id: 'persona-1',
      name: '高级研究员',
      description: null,
      instructions: '列出证据与限制。',
    })
    createSkill.mockResolvedValue({
      id: 'skill-1',
      name: '风险提示',
      description: null,
      instructions: '说明主要风险。',
      kind: 'prompt',
    })
    updateSkill.mockResolvedValue({
      id: 'skill-1',
      name: '风险清单',
      description: null,
      instructions: '用清单说明主要风险。',
      kind: 'prompt',
    })
    const { result } = renderHook(() => useAiChat())
    await act(async () => undefined)

    await act(() =>
      result.current.savePersona({
        name: '研究员',
        description: null,
        instructions: '列出证据。',
      })
    )
    await act(() =>
      result.current.savePersona({
        id: 'persona-1',
        name: '高级研究员',
        description: null,
        instructions: '列出证据与限制。',
      })
    )
    expect(updatePersona).toHaveBeenCalledWith(
      'persona-1',
      expect.objectContaining({ name: '高级研究员' })
    )
    await act(() => result.current.removePersona('persona-1'))
    expect(deletePersona).toHaveBeenCalledWith('persona-1')

    await act(() =>
      result.current.saveSkill({
        name: '风险提示',
        description: null,
        instructions: '说明主要风险。',
        kind: 'prompt',
      })
    )
    await act(() =>
      result.current.saveSkill({
        id: 'skill-1',
        name: '风险清单',
        description: null,
        instructions: '用清单说明主要风险。',
        kind: 'prompt',
      })
    )
    expect(updateSkill).toHaveBeenCalledWith(
      'skill-1',
      expect.objectContaining({ kind: 'prompt', name: '风险清单' })
    )
    await act(() => result.current.removeSkill('skill-1'))
    expect(deleteSkill).toHaveBeenCalledWith('skill-1')
  })

  it.each(['summarize', 'explain', 'visualize', 'rewrite'])(
    'submits the %s command as a text request',
    async (commandId) => {
      stream.mockResolvedValue(undefined)
      const { result } = renderHook(() => useAiChat())
      await act(() =>
        result.current.sendMessage({ ...payload('原始材料'), commandId })
      )
      expect(stream).toHaveBeenCalledTimes(1)
      expect(stream.mock.calls[0][0].message).toContain('原始材料')
      expect(stream.mock.calls[0][0].message).not.toBe('原始材料')
    }
  )

  it('shows a neutral sidebar title for the first 观象 message', async () => {
    stream.mockResolvedValue(undefined)
    const { result } = renderHook(() => useAiChat())
    const message = '/观象八字 2005-12-23'
    await act(() =>
      result.current.sendMessage({ ...payload(message), modelId: '' })
    )
    expect(stream.mock.calls[0][0].message).toBe(message)
    expect(result.current.conversations[0].title).toBe('观象研习')
  })

  it.each(['checking', 'unavailable'] as const)(
    'protects new commands, edits and retries when the engine is %s',
    async (status) => {
      authState.user = { id: 7 }
      stream.mockImplementationOnce(async (_, { onEvent }) => {
        onEvent(aiEvent('run.started', 0, { user_message_id: 'saved-user' }))
        onEvent(
          aiEvent('message.completed', 1, {
            blocks: [{ type: 'text', text: '旧结果', format: 'markdown' }],
          })
        )
      })
      const { result, rerender } = renderHook(() => useAiChat())
      const command = '/观象 黄历 2000-01-01'
      await act(() => result.current.sendMessage(payload(command)))
      const history = result.current.messages
      expect(history).toHaveLength(2)
      vi.mocked(useMetaphysicsAvailability).mockReturnValue(status)
      rerender()
      await expect(
        result.current.sendMessage(payload(command))
      ).rejects.toThrow(/观象引擎/)
      await expect(
        result.current.sendMessage({
          ...payload('黄历 2000-01-01'),
          commandId: 'metaphysics',
        })
      ).rejects.toThrow(/观象引擎/)
      const edits = vi.mocked(updateAiMessage).mock.calls.length
      await act(() => result.current.editMessage('saved-user', command))
      await act(() => result.current.regenerate(history[1].id))
      act(() => result.current.retryLast())
      expect(updateAiMessage).toHaveBeenCalledTimes(edits)
      expect(stream).toHaveBeenCalledTimes(1)
      expect(result.current.messages).toEqual(history)
      expect(result.current.runState).toMatchObject({
        status: 'error',
        message: expect.stringContaining('观象引擎'),
      })
    }
  )

  it('keeps saved history intact if editing fails', async () => {
    authState.user = { id: 7 }
    vi.mocked(fetchAiConversation).mockResolvedValueOnce({
      id: 'saved-chat',
      title: 'Saved',
      created_at: '',
      updated_at: '',
      messages: [
        {
          id: 'saved-user',
          sequence: 0,
          conversation_id: 'saved-chat',
          role: 'user',
          blocks: [{ type: 'text', text: 'original', format: 'markdown' }],
          status: 'completed',
          created_at: '2026-11-18T11:02:00Z',
          updated_at: '',
        },
        {
          id: 'saved-answer',
          sequence: 1,
          conversation_id: 'saved-chat',
          role: 'assistant',
          blocks: [
            { type: 'text', text: 'answer', format: 'markdown' },
            {
              type: 'custom',
              name: 'sun-world.reasoning-summary',
              payload: 'saved summary',
            },
          ],
          status: 'completed',
          created_at: '2026-11-18T11:03:00Z',
          updated_at: '',
        },
      ],
    })
    stream.mockRejectedValueOnce(new Error('保存失败'))
    const { result } = renderHook(() => useAiChat())
    await act(async () => result.current.selectConversation('saved-chat'))
    const original = result.current.messages
    expect(original[1]).toMatchObject({
      reasoningSummary: 'saved summary',
      blocks: [{ type: 'text', text: 'answer', format: 'markdown' }],
    })
    expect(original.map((item) => item.createdAt)).toEqual([
      '2026-11-18T11:02:00Z',
      '2026-11-18T11:03:00Z',
    ])
    await act(() => result.current.editMessage('saved-user', 'edited'))
    expect(result.current.messages).toEqual(original)
    expect(result.current.runState).toMatchObject({
      status: 'error',
      message: '保存失败',
    })
    expect(stream).toHaveBeenCalledTimes(1)
    expect(updateAiMessage).not.toHaveBeenCalled()
  })

  it('restores a rejected file submission before it enters saved history', async () => {
    authState.user = { id: 7 }
    providers.mockResolvedValue([
      {
        id: 'deepseek',
        name: 'Demo',
        is_default: true,
        supports_images: false,
      },
    ])
    stream.mockRejectedValueOnce(
      Object.assign(new Error('附件无效'), { status: 422 })
    )
    const { result } = renderHook(() => useAiChat())
    await act(async () => {})
    const before = result.current.conversations
    await act(async () => {
      await expect(
        result.current.sendMessage({
          ...payload('read'),
          files: [new File(['hello'], 'a.md')],
        })
      ).rejects.toThrow('附件无效')
    })
    expect(stream.mock.calls[0][0].attachments).toEqual([
      { filename: 'a.md', data_base64: 'aGVsbG8=' },
    ])
    expect(result.current.messages).toEqual([])
    expect(result.current.conversations).toEqual(before)
    expect(result.current.runState.status).toBe('idle')
  })

  it('does not upload files stopped while reading them', async () => {
    authState.user = { id: 7 }
    providers.mockResolvedValue([
      {
        id: 'deepseek',
        name: 'Demo',
        is_default: true,
        supports_images: false,
      },
    ])
    const { result } = renderHook(() => useAiChat())
    await act(async () => {})
    await act(async () => {
      const reading = result.current.sendMessage({
        ...payload('read'),
        files: [new File(['hello'], 'a.md')],
      })
      result.current.stop()
      await expect(reading).rejects.toThrow('附件尚未发送')
    })
    expect(stream).not.toHaveBeenCalled()
    expect(result.current.messages).toEqual([])
  })

  it.each(['http', 'event'])(
    'can recover files after stopping before acknowledgement and retry rejection (%s)',
    async (rejection) => {
      authState.user = { id: 7 }
      providers.mockResolvedValue([
        {
          id: 'deepseek',
          name: 'Demo',
          is_default: true,
          supports_images: true,
        },
      ])
      const { result } = renderHook(() => useAiChat())
      await act(async () => {})
      const draft = { ...payload('看图'), files: [new File(['img'], 'a.png')] }
      stream.mockImplementationOnce(async () => {
        result.current.stop()
      })
      await act(() => result.current.sendMessage(draft))
      expect(result.current.runState).toMatchObject({
        status: 'error',
        retryable: true,
        retryDraft: draft,
      })
      stream.mockImplementationOnce(async (_, options) => {
        if (rejection === 'http')
          throw Object.assign(new Error('图片已关闭'), { status: 422 })
        options.onEvent(
          aiEvent('run.failed', 0, {
            code: 'AI_ATTACHMENT_INVALID',
            message: '图片已关闭',
            retryable: false,
          })
        )
      })
      await act(async () => {
        await expect(result.current.retryLast()).rejects.toThrow('图片已关闭')
      })
      expect(stream.mock.calls[1][0]).toEqual(stream.mock.calls[0][0])
      expect(result.current.messages).toEqual([])
      expect(result.current.runState.status).toBe('idle')
      expect(result.current.conversations[0].title).toBe('新对话')
    }
  )

  it('reuses the original upload and turn id on retry and only the parent id on edit', async () => {
    authState.user = { id: 7 }
    providers.mockResolvedValue([
      {
        id: 'deepseek',
        name: 'Demo',
        is_default: true,
        supports_images: false,
      },
    ])
    const { result } = renderHook(() => useAiChat())
    await act(async () => {})
    const requests: unknown[] = []
    stream.mockImplementation(async (request, options) => {
      requests.push(structuredClone(request))
      if (requests.length === 1) throw new Error('network')
      options.onEvent(
        aiEvent('run.started', 0, {
          user_message_id: 'saved-user',
          history_revision: 1,
        })
      )
      options.onEvent(
        aiEvent('message.completed', 1, {
          blocks: [{ type: 'text', text: 'ok' }],
          history_revision: 2,
        })
      )
    })
    await act(() =>
      result.current.sendMessage({
        ...payload('read'),
        files: [new File(['hello'], 'a.md')],
      })
    )
    expect(result.current.messages[0].filesPending).toBe(true)
    await act(async () => {
      await result.current.retryLast()
    })
    expect(requests[1]).toEqual(requests[0])
    expect(result.current.messages[0].filesPending).toBe(false)
    expect(result.current.messages[0].attachments?.[0].size).toBe(5)
    await act(() =>
      result.current.editMessage('saved-user', 'edit', 'model:deepseek')
    )
    expect(requests[2]).toMatchObject({
      parent_message_id: 'saved-user',
      message: 'edit',
    })
    expect(requests[2]).not.toHaveProperty('attachments')
  })

  it('rejects guest files and unknown commands before starting a stream', async () => {
    const { result } = renderHook(() => useAiChat())
    const attachment = new File(['content'], 'notes.md')

    await act(async () => {
      await expect(
        result.current.sendMessage({
          markdown: 'read',
          files: [attachment],
          modelId: 'model:deepseek',
        })
      ).rejects.toThrow('附件仅用于登录后的普通对话')
      await expect(
        result.current.sendMessage({
          markdown: 'run command',
          files: [],
          modelId: 'model:deepseek',
          commandId: 'unknown',
        })
      ).rejects.toThrow('当前服务暂不支持此命令')
    })
    expect(stream).not.toHaveBeenCalled()
  })
})
