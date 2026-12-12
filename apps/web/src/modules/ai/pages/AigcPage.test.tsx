import { MemoryRouter } from 'react-router'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { useAuthStore } from '@/store/auth'
import { ThemeProvider } from '@/shared/design/theme'
import { AppPageContributions } from '@/app/extensions/AppPageContributions'
import { useAiChat } from '../composables/useAiChat'
import { AigcPage } from './AigcPage'

vi.mock('../composables/useAiChat')
vi.mock('@/modules/blog/api', () => ({ saveDraft: vi.fn() }))

function chatFixture(
  overrides: Partial<ReturnType<typeof useAiChat>> = {}
): ReturnType<typeof useAiChat> {
  return {
    metaphysics: 'available',
    conversations: [],
    historyControls: undefined,
    activeConversationId: 'chat-local-test',
    messages: [],
    runState: { status: 'idle' },
    providers: [
      { id: 'openai-guest', name: 'OpenAI', defaultModel: 'gpt-6.1-sol' },
    ],
    providerProfiles: [],
    historyLoad: { status: 'ready', retry: vi.fn() },
    profileLoad: { status: 'ready', retry: vi.fn() },
    providerLoad: { status: 'ready', retry: vi.fn() },
    reasoningEffort: 'medium',
    setReasoningEffort: vi.fn(),
    personas: [],
    skills: [],
    selectedPersonaId: null,
    selectedSkillIds: [],
    capabilityStatus: 'guest',
    capabilityError: null,
    isAuthenticated: false,
    accountKey: null,
    startConversation: vi.fn(),
    selectConversation: vi.fn(),
    sendMessage: vi.fn(),
    stop: vi.fn(),
    editMessage: vi.fn(),
    regenerate: vi.fn(),
    retryLast: vi.fn(),
    setFeedback: vi.fn(),
    saveProvider: vi.fn(),
    selectPersona: vi.fn(),
    toggleSkill: vi.fn(),
    refreshCapabilities: vi.fn(),
    savePersona: vi.fn(),
    removePersona: vi.fn(),
    saveSkill: vi.fn(),
    removeSkill: vi.fn(),
    ...overrides,
  }
}

describe('AigcPage', () => {
  it.each(['checking', 'unavailable'] as const)(
    'keeps ordinary chat available and hides the palette option while the engine is %s',
    async (status) => {
      const user = userEvent.setup()
      const sendMessage = vi.fn()
      vi.mocked(useAiChat).mockReturnValue(
        chatFixture({ sendMessage, metaphysics: status })
      )
      render(
        <MemoryRouter>
          <ThemeProvider>
            <AppPageContributions>
              <AigcPage />
            </AppPageContributions>
          </ThemeProvider>
        </MemoryRouter>
      )
      const editor = screen.getByRole('textbox', { name: '询问 Sun World AI' })
      await user.type(editor, '/')
      expect(screen.getByRole('option', { name: /总结内容/ })).toBeVisible()
      expect(screen.queryByRole('option', { name: /观象/ })).toBeNull()
      await user.clear(editor)
      await user.type(editor, '普通对话{Enter}')
      expect(sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ markdown: '普通对话' })
      )
    }
  )

  it('sends an engine command from the palette or as pasted text without a model', async () => {
    const user = userEvent.setup()
    const sendMessage = vi.fn()
    vi.mocked(useAiChat).mockReturnValue(
      chatFixture({ providers: [], sendMessage })
    )
    render(
      <MemoryRouter>
        <ThemeProvider>
          <AppPageContributions>
            <AigcPage />
          </AppPageContributions>
        </ThemeProvider>
      </MemoryRouter>
    )
    const editor = screen.getByRole('textbox', { name: '询问 Sun World AI' })
    const send = () => screen.getByRole('button', { name: '发送消息' })
    await user.type(editor, '普通对话')
    expect(send()).toBeDisabled()
    await user.clear(editor)
    await user.type(editor, '/观象')
    await user.click(screen.getByRole('option', { name: /观象/ }))
    await user.type(editor, '黄历 2026-11-25')
    await user.click(send())
    expect(sendMessage).toHaveBeenCalledWith({
      markdown: '黄历 2026-11-25',
      files: [],
      commandId: 'metaphysics',
      modelId: '',
    })
    await user.type(editor, '/观象八字 2005-12-23')
    await user.keyboard('{Enter}')
    expect(sendMessage).toHaveBeenLastCalledWith({
      markdown: '/观象八字 2005-12-23',
      files: [],
      commandId: undefined,
      modelId: '',
    })
  })

  it('renders the package-owned AI workspace', async () => {
    const user = userEvent.setup()
    const setReasoningEffort = vi.fn()
    vi.mocked(useAiChat).mockReturnValue(chatFixture({ setReasoningEffort }))

    render(
      <MemoryRouter>
        <ThemeProvider>
          <AppPageContributions>
            <AigcPage />
          </AppPageContributions>
        </ThemeProvider>
      </MemoryRouter>
    )

    expect(
      await screen.findByRole('link', { name: '博客问答' })
    ).toHaveAttribute('href', '/aigc/blog-qa')
    expect(screen.getByRole('link', { name: '博客文章' })).toHaveAttribute(
      'href',
      '/home'
    )
    expect(screen.queryByLabelText('添加附件')).toBeNull()
    expect(
      screen.getByRole('region', { name: 'Sun World AI 工作区' })
    ).toBeInTheDocument()
    expect(screen.getByText('今天有什么计划？')).toBeInTheDocument()
    const reasoning = screen.getByRole('button', {
      name: '模型与思考程度，GPT-6.1 Sol，中',
    })
    expect(reasoning).toHaveAttribute('aria-haspopup', 'menu')
    expect(reasoning).toHaveTextContent('GPT-6.1 Sol')
    await user.click(reasoning)
    expect(
      await screen.findByRole('menuitemradio', { name: '中' })
    ).toHaveAttribute('aria-checked', 'true')
    const selectModel = await screen.findByRole('menuitem', {
      name: '选择模型，当前 GPT-6.1 Sol',
    })
    await user.click(selectModel)
    const availableModel = await screen.findByRole('menuitemradio', {
      name: /GPT-6.1 Sol/,
    })
    expect(availableModel).toHaveAttribute('aria-checked', 'true')
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(1)
    await user.click(screen.getByRole('menuitem', { name: '返回思考程度' }))
    expect(
      await screen.findByRole('menuitemradio', { name: '中' })
    ).toBeVisible()
    await user.click(screen.getByRole('menuitemradio', { name: '高' }))
    expect(setReasoningEffort).toHaveBeenCalledWith('high')
    expect(screen.queryByRole('link', { name: '工作' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /登录/ })).toHaveAttribute(
      'href',
      '/login'
    )
    const themeSwitch = screen.getByRole('button', {
      name: /切换到(深色|浅色)模式/,
    })
    const previousTheme = document.documentElement.dataset.colorMode
    await user.click(themeSwitch)
    expect(document.documentElement.dataset.colorMode).toBe(
      previousTheme === 'dark' ? 'light' : 'dark'
    )
    await user.click(screen.getByRole('button', { name: '插件' }))
    expect(screen.getByRole('button', { name: '模型设置' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /角色与 Skills 设置/ })
    ).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: '收起对话列表' }))
    expect(
      screen
        .getByRole('button', { name: '打开对话列表' })
        .querySelector('img[src="/logo.svg"]')
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /切换到(深色|浅色)模式/ })
    ).toBeInTheDocument()
  })
  it('remounts the account workspace and protects a new provider editor from a late save', async () => {
    const user = userEvent.setup()
    const before = useAuthStore.getState()
    const pending = Promise.withResolvers<void>()
    const save = vi.fn(() => pending.promise)
    const account = {
      id: 7,
      username: 'first',
      name: 'First',
      age: 0,
      birth_day: '',
      email: '',
      phone: '',
      sex: 0,
      status: true,
    }
    try {
      act(() =>
        useAuthStore.setState({ user: account, status: 'authenticated' })
      )
      vi.mocked(useAiChat).mockImplementation(() =>
        chatFixture({
          accountKey: useAuthStore.getState().user?.id ?? null,
          isAuthenticated: true,
          saveProvider: save,
          providers: [
            {
              id: 'deepseek',
              name: 'DeepSeek',
              defaultModel: 'chat',
              defaultBaseUrl: 'https://example.test',
            },
          ],
        })
      )
      const { rerender } = render(<AigcPage />, {
        wrapper: ({ children }) => (
          <MemoryRouter>
            <ThemeProvider>
              <AppPageContributions>{children}</AppPageContributions>
            </ThemeProvider>
          </MemoryRouter>
        ),
      })
      const openSettings = async () => {
        await user.click(screen.getByRole('button', { name: '插件' }))
        await user.click(screen.getByRole('button', { name: '模型设置' }))
      }
      await user.type(
        screen.getByRole('textbox', { name: '询问 Sun World AI' }),
        'first account draft'
      )
      await openSettings()
      await user.type(screen.getByLabelText('配置名称'), ' old account')
      await user.click(screen.getByRole('button', { name: /保存配置/ }))
      expect(save).toHaveBeenCalledTimes(1)
      act(() => useAuthStore.setState({ user: { ...account, id: 8 } }))
      rerender(<AigcPage />)
      expect(screen.queryByRole('dialog', { name: '模型与服务商' })).toBeNull()
      expect(
        screen.getByRole('textbox', { name: '询问 Sun World AI' })
      ).toHaveValue('')
      await openSettings()
      expect(screen.getByLabelText('配置名称')).toHaveValue('DeepSeek')
      await act(async () => pending.resolve())
      expect(screen.getByRole('dialog', { name: '模型与服务商' })).toBeVisible()
    } finally {
      act(() => useAuthStore.setState(before))
    }
  })

  it('offers independent retries without a misleading empty history', async () => {
    const user = userEvent.setup()
    const historyLoad = { status: 'error' as const, retry: vi.fn() }
    const profileLoad = { status: 'error' as const, retry: vi.fn() }
    const providerLoad = { status: 'error' as const, retry: vi.fn() }
    vi.mocked(useAiChat).mockReturnValue(
      chatFixture({
        isAuthenticated: true,
        providers: [],
        historyLoad,
        profileLoad,
        providerLoad,
      })
    )
    render(
      <MemoryRouter>
        <ThemeProvider>
          <AppPageContributions>
            <AigcPage />
          </AppPageContributions>
        </ThemeProvider>
      </MemoryRouter>
    )

    expect(screen.queryByText('开始聊天后会显示在这里')).toBeNull()
    expect(screen.getByText('对话历史加载失败')).toBeVisible()
    expect(screen.getByText('个人模型加载失败')).toBeVisible()
    expect(screen.getByText('公共模型加载失败')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '重新加载对话历史' }))
    expect(historyLoad.retry).toHaveBeenCalledOnce()
    expect(profileLoad.retry).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '重新加载个人模型' }))
    expect(profileLoad.retry).toHaveBeenCalledOnce()
    expect(providerLoad.retry).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '重新加载公共模型' }))
    expect(providerLoad.retry).toHaveBeenCalledOnce()
  })

  it('uses the current selection for send, regenerate and edit even when a saved profile is the default', async () => {
    const user = userEvent.setup()
    const sendMessage = vi.fn()
    const editMessage = vi.fn()
    const regenerate = vi.fn()
    vi.mocked(useAiChat).mockReturnValue(
      chatFixture({
        isAuthenticated: true,
        sendMessage,
        editMessage,
        regenerate,
        messages: [
          {
            id: 'user',
            conversationId: 'chat-local-test',
            role: 'user',
            status: 'completed',
            blocks: [{ type: 'text', text: '原问题' }],
          },
          {
            id: 'reply',
            conversationId: 'chat-local-test',
            role: 'assistant',
            status: 'completed',
            blocks: [{ type: 'text', text: '原回复' }],
          },
        ],
        providers: [
          {
            id: 'qwen',
            name: 'Qwen',
            defaultModel: 'qwen3.5',
            isDefault: true,
          },
        ],
        providerProfiles: [
          {
            id: 'personal',
            name: '我的模型',
            provider: 'deepseek',
            baseUrl: 'https://api.deepseek.com',
            model: 'deepseek-chat',
            isDefault: true,
            hasApiKey: true,
          },
        ],
      })
    )
    render(
      <MemoryRouter>
        <ThemeProvider>
          <AppPageContributions>
            <AigcPage />
          </AppPageContributions>
        </ThemeProvider>
      </MemoryRouter>
    )

    await user.click(
      screen.getByRole('button', { name: '选择模型，当前 deepseek-chat' })
    )
    expect(
      await screen.findByRole('menuitemradio', { name: /deepseek-chat/ })
    ).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByRole('menuitemradio', { name: /qwen3.5/i }))
    expect(
      screen.getByRole('button', { name: '选择模型，当前 qwen3.5' })
    ).toBeVisible()
    await user.type(
      screen.getByRole('textbox', { name: '询问 Sun World AI' }),
      '你好'
    )
    await user.click(screen.getByRole('button', { name: '发送消息' }))

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ markdown: '你好', modelId: 'model:qwen' })
    )

    await user.click(screen.getByRole('button', { name: '重新生成' }))
    expect(regenerate).toHaveBeenCalledWith('reply', 'model:qwen')
    await user.click(screen.getByRole('button', { name: '编辑消息' }))
    await user.type(
      screen.getByRole('textbox', { name: '编辑消息内容' }),
      '追加'
    )
    await user.click(
      screen.getByRole('button', { name: '选择模型，当前 qwen3.5' })
    )
    await user.click(
      await screen.findByRole('menuitemradio', { name: /deepseek-chat/ })
    )
    await user.click(screen.getByRole('button', { name: '保存编辑' }))
    expect(editMessage).toHaveBeenCalledWith(
      'user',
      '原问题追加',
      'profile:personal'
    )
    await user.click(screen.getByRole('button', { name: '重新生成' }))
    expect(regenerate).toHaveBeenLastCalledWith('reply', 'profile:personal')
  })
})

it('only lets the current author save a completed answer to a private draft and reuses its id after a failed save', async () => {
  const { saveDraft } = await import('@/modules/blog/api')
  const user = userEvent.setup()
  const before = useAuthStore.getState()
  const account = {
    id: 42,
    name: '林',
    roles: [{ code: 'admin' }],
    sex: 0,
    age: 0,
    phone: '',
    email: '',
    birth_day: '',
    status: true,
  }
  const message = {
    id: 'answer',
    role: 'assistant' as const,
    conversationId: 'chat',
    status: 'completed' as const,
    blocks: [{ type: 'text' as const, text: '# 示例标题\n正文' }],
    reasoningSummary: '不应写入',
  }
  vi.mocked(useAiChat).mockReturnValue(
    chatFixture({
      isAuthenticated: true,
      accountKey: 42,
      messages: [
        message,
        { ...message, id: 'failed', status: 'failed' },
        { ...message, id: 'question', role: 'user' },
      ],
    })
  )
  const save = vi.mocked(saveDraft)
  save
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(async (draft_id, payload) => ({
      ...payload,
      draft_id,
      title: payload.document.title,
      revision: 1,
      published_revision: 0,
      schedule_attempts: 0,
      publication_state: 'unpublished' as const,
      updated_at: '2026-12-12',
    }))
  try {
    act(() =>
      useAuthStore.setState({
        user: { ...account, roles: [] },
        status: 'authenticated',
      })
    )
    render(
      <MemoryRouter>
        <ThemeProvider>
          <AppPageContributions>
            <AigcPage />
          </AppPageContributions>
        </ThemeProvider>
      </MemoryRouter>
    )
    expect(screen.queryByRole('button', { name: '存为私人草稿' })).toBeNull()
    act(() => useAuthStore.setState({ user: account }))
    await user.click(screen.getByRole('button', { name: '存为私人草稿' }))
    expect(await screen.findByText('草稿未保存')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '重试保存草稿' }))
    const id = save.mock.calls[0][0]
    expect(
      await screen.findByRole('link', { name: '打开私人草稿' })
    ).toHaveAttribute('href', '/write?draft=' + id)
    expect(save.mock.calls[1]).toEqual([
      id,
      {
        blog_id: null,
        base_revision: null,
        expected_revision: 0,
        document: {
          title: '示例标题',
          author: '林',
          content: '# 示例标题\n正文',
          tag: [],
          category: null,
          abstract: '',
        },
      },
    ])
  } finally {
    act(() => useAuthStore.setState(before))
  }
})
