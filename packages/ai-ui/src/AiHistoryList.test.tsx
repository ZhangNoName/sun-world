import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AiWorkspace, type AiWorkspaceProps } from './AiWorkspace'
import type { AiHistoryControls, AiUiMessage } from './types'

function setup(
  overrides: Partial<AiHistoryControls> = {},
  messages: AiUiMessage[] = []
) {
  const controls: AiHistoryControls = {
    query: '',
    onQueryChange: vi.fn(),
    newestFirst: true,
    onNewestFirstChange: vi.fn(),
    archived: false,
    onArchivedChange: vi.fn(),
    hasMore: false,
    loading: false,
    onLoadMore: vi.fn(),
    onManage: vi.fn().mockResolvedValue(undefined),
    hasOlder: false,
    loadingOlder: false,
    onLoadOlder: vi.fn(),
    ...overrides,
  }
  const props: AiWorkspaceProps = {
    conversations: [
      { id: 'c1', title: '项目周报' },
      { id: 'c2', title: '旅行计划' },
    ],
    activeConversationId: 'c1',
    messages,
    runState: { status: 'idle' },
    historyControls: controls,
    onNewConversation: vi.fn(),
    onSelectConversation: vi.fn(),
    onSend: vi.fn(),
    onStop: vi.fn(),
    onEditMessage: vi.fn(),
    onRegenerate: vi.fn(),
    onFeedback: vi.fn(),
  }
  const user = userEvent.setup()
  const view = render(<AiWorkspace {...props} />)
  return { user, props, controls, ...view }
}

function button(name: string) {
  return screen.getByRole('button', { name })
}

function deferred() {
  let resolve!: () => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<void>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

describe('chat history controls', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('lets the host filter, order and paginate, even when the active chat is not listed', async () => {
    const { user, controls, props, rerender } = setup({
      query: '搜索词',
      newestFirst: false,
      hasMore: true,
      canManage: (id) => id !== 'c2',
    })
    const list = screen.getByRole('navigation', { name: '最近聊天' })
    expect(within(list).getAllByRole('button')[0]).toHaveTextContent('项目周报')
    expect(within(list).getByText('旅行计划')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: '管理聊天 旅行计划' })
    ).not.toBeInTheDocument()
    const input = screen.getByRole('searchbox', { name: '搜索聊天' })
    expect(input).toHaveValue('搜索词')
    await user.type(input, 'x')
    expect(controls.onQueryChange).toHaveBeenCalledWith('搜索词x')
    await user.click(button('清空搜索'))
    expect(controls.onQueryChange).toHaveBeenLastCalledWith('')
    await user.click(button('按最近会话排序'))
    expect(controls.onNewestFirstChange).toHaveBeenCalledWith(true)
    await user.click(button('加载更多聊天'))
    expect(controls.onLoadMore).toHaveBeenCalledOnce()
    await user.click(button('已归档'))
    expect(controls.onArchivedChange).toHaveBeenCalledWith(true)
    rerender(
      <AiWorkspace
        {...props}
        conversations={[props.conversations[1]]}
        historyControls={{ ...controls, archived: true, loading: true }}
      />
    )
    expect(button('已归档')).toHaveAttribute('aria-pressed', 'true')
    expect(button('正在加载…')).toBeDisabled()
    expect(
      screen.getByRole('textbox', { name: '询问 Sun World AI' })
    ).toBeEnabled()
    await user.click(button('旅行计划'))
    expect(props.onSelectConversation).toHaveBeenCalledWith('c2')
    await user.click(button('最近'))
    expect(controls.onArchivedChange).toHaveBeenLastCalledWith(false)
  })

  it('retains local sorting, search and collapse without the optional controls', async () => {
    const { user, props, rerender } = setup()
    rerender(<AiWorkspace {...props} historyControls={undefined} />)
    expect(
      screen.queryByRole('button', { name: '已归档' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /管理聊天/ })
    ).not.toBeInTheDocument()
    await user.click(button('按最早会话排序'))
    const history = screen.getByRole('navigation', { name: '最近聊天' })
    expect(within(history).getAllByRole('button')[0]).toHaveTextContent(
      '旅行计划'
    )
    await user.click(button('搜索聊天'))
    await user.type(screen.getByRole('searchbox'), '周报')
    expect(screen.queryByText('旅行计划')).not.toBeInTheDocument()
    await user.click(button('最近'))
    expect(screen.queryByText('项目周报')).not.toBeInTheDocument()
  })

  it('validates titles, blocks duplicate submits and keeps the draft on failure', async () => {
    const pending = deferred()
    const onManage = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(undefined)
    const { user } = setup({ onManage })
    await user.click(button('管理聊天 项目周报'))
    await user.click(await screen.findByRole('menuitem', { name: '重命名' }))
    const input = await screen.findByRole('textbox', { name: '聊天标题' })
    expect(input).toHaveValue('项目周报')
    expect(input).toHaveAttribute('maxlength', '128')
    await user.clear(input)
    await user.type(input, '   ')
    expect(button('保存')).toBeDisabled()
    fireEvent.change(input, { target: { value: '长'.repeat(129) } })
    expect(button('保存')).toBeDisabled()
    fireEvent.change(input, { target: { value: '  新标题  ' } })
    await user.keyboard('{Enter}')
    expect(onManage).toHaveBeenCalledWith('c1', 'rename', '新标题')
    expect(button('保存')).toBeDisabled()
    await user.keyboard('{Enter}{Escape}')
    expect(onManage).toHaveBeenCalledOnce()
    expect(input).toBeDisabled()
    await act(async () => pending.reject())
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '重命名失败，请重试。'
    )
    expect(input).toHaveValue('  新标题  ')
    await user.click(button('保存'))
    expect(onManage).toHaveBeenCalledTimes(2)
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
  })

  it('supports archive and restore, shows local failures, and disables writes separately from reads', async () => {
    const { user, controls, props, rerender } = setup()
    await user.click(button('管理聊天 项目周报'))
    expect(
      screen.queryByRole('menuitem', { name: '导出 Markdown' })
    ).not.toBeInTheDocument()
    await user.click(await screen.findByRole('menuitem', { name: '归档' }))
    expect(controls.onManage).toHaveBeenCalledWith('c1', 'archive')
    vi.mocked(controls.onManage).mockRejectedValueOnce(new Error('server'))
    rerender(
      <AiWorkspace
        {...props}
        historyControls={{ ...controls, archived: true }}
      />
    )
    await user.click(button('管理聊天 旅行计划'))
    expect(
      screen.queryByRole('menuitem', { name: '归档' })
    ).not.toBeInTheDocument()
    await user.click(await screen.findByRole('menuitem', { name: '恢复' }))
    expect(controls.onManage).toHaveBeenLastCalledWith('c2', 'restore')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '恢复失败，请重试。'
    )
    rerender(
      <AiWorkspace
        {...props}
        historyControls={{ ...controls, archived: true, disabled: true }}
      />
    )
    expect(button('管理聊天 项目周报')).toBeDisabled()
    await user.click(button('旅行计划'))
    expect(props.onSelectConversation).toHaveBeenCalledWith('c2')
  })

  it('only deletes after confirmation, and Escape in a dialog keeps the mobile drawer open', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
    )
    const { user, controls } = setup({ archived: true })
    await user.click(button('打开对话列表'))
    const manager = button('管理聊天 项目周报')
    await user.click(manager)
    await screen.findByRole('menu')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(manager).toHaveFocus())
    await user.click(manager)
    await user.click(await screen.findByRole('menuitem', { name: '删除' }))
    expect(
      await screen.findByRole('dialog', { name: '删除聊天？' })
    ).toHaveTextContent('“项目周报”将从聊天历史列表中移除。')
    await user.keyboard('{Escape}')
    expect(controls.onManage).not.toHaveBeenCalled()
    await waitFor(() => expect(manager).toHaveFocus())
    expect(button('收起对话列表')).toBeVisible()
    await user.keyboard('{Enter}')
    await user.click(await screen.findByRole('menuitem', { name: '删除' }))
    await user.click(button('确认删除'))
    expect(controls.onManage).toHaveBeenCalledWith('c1', 'delete')
    await user.click(await screen.findByRole('button', { name: '旅行计划' }))
    await waitFor(() => expect(button('打开对话列表')).toHaveFocus())
  })

  it('discards only the deleted conversation’s draft after confirmation', async () => {
    const { user, props, rerender } = setup()
    const input = () =>
      screen.getByRole('textbox', { name: '询问 Sun World AI' })
    await user.type(input(), '即将删除')
    rerender(<AiWorkspace {...props} activeConversationId="c2" />)
    await user.type(input(), '继续编辑')
    await user.click(button('管理聊天 项目周报'))
    await user.click(await screen.findByRole('menuitem', { name: '删除' }))
    await user.click(button('确认删除'))
    expect(input()).toHaveValue('继续编辑')
    rerender(<AiWorkspace {...props} />)
    expect(input()).toHaveValue('')
  })

  it('keeps the confirmation open on conflict and renders only safe, local messages', async () => {
    const conflict = new Error('raw conflict details')
    conflict.name = 'HistoryConflict'
    const onManage = vi
      .fn()
      .mockRejectedValueOnce(conflict)
      .mockRejectedValueOnce(new Error('raw error details'))
    const { user, props, rerender } = setup({ onManage })
    await user.click(button('管理聊天 项目周报'))
    await user.click(await screen.findByRole('menuitem', { name: '删除' }))
    await user.click(button('确认删除'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '会话已变化或正在生成，请核对最新记录后重试。'
    )
    expect(screen.queryByText(/raw/)).not.toBeInTheDocument()
    rerender(
      <AiWorkspace {...props} conversations={[{ id: 'c1', title: '新版本' }]} />
    )
    expect(button('确认删除')).toBeDisabled()
    fireEvent.submit(button('确认删除').closest('form')!)
    expect(onManage).toHaveBeenCalledOnce()
    await user.click(button('关闭'))
    await user.click(button('管理聊天 新版本'))
    await user.click(await screen.findByRole('menuitem', { name: '删除' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent('新版本')
    await user.click(button('确认删除'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '删除失败，请重试。'
    )
    expect(screen.queryByText(/raw/)).not.toBeInTheDocument()
    await user.click(button('取消'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(onManage).toHaveBeenCalledTimes(2)
  })

  it('keeps a conflicted rename available to copy but locks submission until reopening', async () => {
    const conflict = Object.assign(new Error('old'), {
      name: 'HistoryConflict',
    })
    const onManage = vi.fn().mockRejectedValueOnce(conflict)
    const { user } = setup({ onManage })
    await user.click(button('管理聊天 项目周报'))
    await user.click(await screen.findByRole('menuitem', { name: '重命名' }))
    const input = await screen.findByRole('textbox', { name: '聊天标题' })
    fireEvent.change(input, { target: { value: '我的修改' } })
    await user.click(button('保存'))
    expect(await screen.findByRole('alert')).toHaveTextContent('会话已变化')
    expect(input).toHaveValue('我的修改')
    expect(input).toHaveAttribute('readonly')
    expect(button('保存')).toBeDisabled()
    await user.click(input)
    await user.keyboard('{Enter}')
    expect(onManage).toHaveBeenCalledOnce()
    await user.click(button('关闭'))
    await user.click(button('管理聊天 项目周报'))
    await user.click(await screen.findByRole('menuitem', { name: '重命名' }))
    expect(button('保存')).toBeEnabled()
  })

  it('blocks pagination, retry, edit and regeneration while history writes are disabled', async () => {
    const message: AiUiMessage = {
      id: 'question',
      conversationId: 'c1',
      role: 'user',
      status: 'completed',
      blocks: [{ type: 'text', text: '内容' }],
    }
    const { props, controls, rerender } = setup({ hasOlder: true }, [
      message,
      { ...message, id: 'answer', role: 'assistant' },
    ])
    const failed: AiWorkspaceProps = {
      ...props,
      runState: { status: 'error', retryable: true, message: '请求失败' },
      onRetry: vi.fn(),
    }
    rerender(
      <AiWorkspace
        {...failed}
        historyControls={{ ...controls, disabled: true }}
      />
    )
    const actions = ['加载更早的消息', '重试', '编辑消息', '重新生成']
    actions.forEach((name) => expect(button(name)).toBeDisabled())
    expect(button('复制回答')).toBeEnabled()
    rerender(<AiWorkspace {...failed} />)
    actions.forEach((name) => expect(button(name)).toBeEnabled())
  })

  it('keeps export cancellable across filters and ignores late completion after restarting in the archive', async () => {
    const first = deferred()
    const second = deferred()
    const onExport = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const { user, controls, props, rerender } = setup({ onExport })
    await user.click(button('管理聊天 项目周报'))
    await user.click(
      await screen.findByRole('menuitem', { name: '导出 Markdown' })
    )
    expect(onExport).toHaveBeenCalledWith('c1', expect.any(AbortSignal))
    const signal = onExport.mock.calls[0][1] as AbortSignal
    expect(button('管理聊天 旅行计划')).toBeDisabled()
    rerender(
      <AiWorkspace
        {...props}
        conversations={[props.conversations[1]]}
        historyControls={{
          ...controls,
          archived: true,
          query: '旅行',
          onExport: (id, signal) => onExport(id, signal),
        }}
      />
    )
    expect(signal.aborted).toBe(false)
    expect(screen.getByRole('status')).toHaveTextContent('正在导出“项目周报”')
    await user.click(button('取消导出'))
    expect(signal.aborted).toBe(true)
    expect(screen.getByRole('status')).toHaveTextContent('已取消导出。')
    await user.click(button('管理聊天 旅行计划'))
    await user.click(
      await screen.findByRole('menuitem', { name: '导出 Markdown' })
    )
    expect(onExport).toHaveBeenLastCalledWith('c2', expect.any(AbortSignal))
    await act(async () => first.resolve())
    expect(screen.getByRole('status')).toHaveTextContent('正在导出“旅行计划”')
    expect(button('管理聊天 旅行计划')).toBeDisabled()
    await act(async () => second.resolve())
    expect(screen.getByRole('status')).toHaveTextContent('Markdown 已导出。')
    expect(button('管理聊天 旅行计划')).toBeEnabled()
    await user.click(button('关闭导出提示'))
    expect(screen.queryByText('Markdown 已导出。')).not.toBeInTheDocument()
    expect(controls.onManage).not.toHaveBeenCalled()
  })

  it('hides local chat export, serializes it with writes and aborts it when the workspace closes', async () => {
    const write = deferred()
    const download = deferred()
    const onExport = vi.fn().mockReturnValue(download.promise)
    const { user, unmount } = setup({
      onExport,
      onManage: () => write.promise,
      canManage: (id) => id === 'c1',
    })
    expect(
      screen.queryByRole('button', { name: '管理聊天 旅行计划' })
    ).not.toBeInTheDocument()
    await user.click(button('管理聊天 项目周报'))
    await user.click(await screen.findByRole('menuitem', { name: '归档' }))
    expect(button('管理聊天 项目周报')).toBeDisabled()
    expect(onExport).not.toHaveBeenCalled()
    await act(async () => write.resolve())
    await user.click(button('管理聊天 项目周报'))
    await user.click(
      await screen.findByRole('menuitem', { name: '导出 Markdown' })
    )
    const signal = onExport.mock.calls[0][1] as AbortSignal
    unmount()
    expect(signal.aborted).toBe(true)
    await act(async () => download.reject(new Error('aborted')))
  })

  it.each([
    ['HistoryConflict', '会话已变化或正在生成，请核对最新记录后重试。'],
    ['Error', '导出失败，请重试。'],
  ])(
    'localizes %s on export and re-enables the menu',
    async (name, message) => {
      const error = Object.assign(new Error('raw export details'), { name })
      const { user } = setup({ onExport: vi.fn().mockRejectedValue(error) })
      await user.click(button('管理聊天 项目周报'))
      await user.click(
        await screen.findByRole('menuitem', { name: '导出 Markdown' })
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(message)
      expect(screen.queryByText(/raw/)).not.toBeInTheDocument()
      expect(button('管理聊天 项目周报')).toBeEnabled()
    }
  )

  it('preserves the reading anchor on retry and prepend, then follows streams only at the bottom', async () => {
    const first: AiUiMessage = {
      id: 'start',
      conversationId: 'c1',
      role: 'user',
      status: 'completed',
      blocks: [{ type: 'text', text: '第一条' }],
    }
    const { user, controls, props, container, rerender } = setup(
      { hasOlder: true },
      [first]
    )
    const transcript = container.querySelector(
      '.sw-ai-transcript'
    ) as HTMLElement
    const anchor = screen.getByRole('article', { name: '你的消息' })
    let height = 1000
    let top = 52
    Object.defineProperties(transcript, {
      clientHeight: { value: 300 },
      scrollHeight: { get: () => height },
    })
    Object.defineProperty(anchor, 'offsetTop', { get: () => top })
    transcript.scrollTop = 0
    fireEvent.scroll(transcript)
    await user.click(button('加载更早的消息'))
    rerender(
      <AiWorkspace
        {...props}
        historyControls={{ ...controls, loadingOlder: true }}
      />
    )
    expect(button('正在加载…')).toBeDisabled()
    top += 24
    rerender(
      <AiWorkspace
        {...props}
        historyControls={{ ...controls, olderError: '早期消息加载失败' }}
      />
    )
    expect(screen.getByRole('alert')).toHaveTextContent('早期消息加载失败')
    expect(transcript.scrollTop).toBe(0)
    await user.click(button('重试加载更早的消息'))
    expect(controls.onLoadOlder).toHaveBeenCalledTimes(2)
    rerender(
      <AiWorkspace
        {...props}
        historyControls={{ ...controls, loadingOlder: true }}
      />
    )
    transcript.scrollTop = 90
    fireEvent.scroll(transcript)
    top += 260
    height += 400
    const messages = [{ ...first, id: 'older' }, first]
    const next = {
      ...props,
      messages,
      historyControls: { ...controls, hasOlder: false },
    }
    rerender(<AiWorkspace {...next} />)
    expect(transcript.scrollTop).toBe(350)
    rerender(<AiWorkspace {...next} runState={{ status: 'running' }} />)
    expect(transcript.scrollTop).toBe(350)
    transcript.scrollTop = 1100
    fireEvent.scroll(transcript)
    rerender(<AiWorkspace {...next} />)
    expect(transcript.scrollTop).toBe(1400)
  })
})
