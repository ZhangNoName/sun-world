import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AiComposerSubmitError } from '@sun-world/ai-composer'
import { AiWorkspace, type AiWorkspaceProps } from './AiWorkspace'
import type { AiUiMessage } from './types'

function message(conversationId: string, id = conversationId): AiUiMessage {
  return {
    conversationId,
    id,
    role: 'user',
    status: 'completed',
    blocks: [{ type: 'text', text: '已发送' }],
  }
}

function setup(
  activeConversationId = 'a',
  messages: AiUiMessage[] = [message(activeConversationId)],
  options: Partial<AiWorkspaceProps> = {}
) {
  const props: AiWorkspaceProps = {
    conversations: [
      { id: 'a', title: '会话 A' },
      { id: 'b', title: '会话 B' },
    ],
    activeConversationId,
    messages,
    runState: { status: 'idle' },
    providers: [{ id: 'model', name: '模型' }],
    onNewConversation: vi.fn(),
    onSelectConversation: vi.fn(),
    onSend: vi.fn(),
    onStop: vi.fn(),
    onEditMessage: vi.fn(),
    onRegenerate: vi.fn(),
    onFeedback: vi.fn(),
    ...options,
  }
  const user = userEvent.setup()
  const { rerender, unmount } = render(<AiWorkspace {...props} />)
  function show(
    id: string,
    messages: AiUiMessage[] = [message(id)],
    running = false
  ) {
    rerender(
      <AiWorkspace
        {...props}
        activeConversationId={id}
        messages={messages}
        runState={running ? { status: 'running' } : { status: 'idle' }}
      />
    )
  }
  return { user, props, show, unmount }
}

const editor = () => screen.getByRole('textbox', { name: '询问 Sun World AI' })
const send = () => screen.getByRole('button', { name: '发送消息' })

it('keeps unsent text per chat in memory through switches, reloads and pagination', async () => {
  const { user, show, unmount } = setup()
  await user.type(editor(), '会话 A 的草稿')
  show('b')
  expect(editor()).toHaveValue('')
  await user.type(editor(), '会话 B 的草稿')
  show('a')
  expect(editor()).toHaveValue('会话 A 的草稿')
  show('a', [])
  expect(editor()).toHaveValue('会话 A 的草稿')
  show('a', [message('a', 'earlier'), message('a')])
  expect(editor()).toHaveValue('会话 A 的草稿')
  await user.clear(editor())
  show('b')
  expect(editor()).toHaveValue('会话 B 的草稿')
  show('a')
  expect(editor()).toHaveValue('')
  unmount()
  setup('b')
  expect(editor()).toHaveValue('')
})

it('starts empty both on new chat and on automatic replacement after deletion', async () => {
  const { user, props, show } = setup()
  await user.type(editor(), '稍后继续')
  await user.click(screen.getByRole('button', { name: '开始新对话' }))
  expect(props.onNewConversation).toHaveBeenCalledOnce()
  show('chat-local-new', [])
  expect(editor()).toHaveValue('')
  show('a')
  expect(editor()).toHaveValue('稍后继续')
  show('chat-local-after-delete', [])
  expect(editor()).toHaveValue('')
})

it('moves only the next draft to the acknowledged ID without dropping focus or reviving sent text', async () => {
  const local = 'chat-local-1'
  const { user, props, show } = setup(local, [])
  await user.type(editor(), '已发送')
  await user.click(send())
  expect(props.onSend).toHaveBeenCalledOnce()
  const optimistic = {
    ...message(local, 'user-local-1'),
    renderKey: 'user-local-1',
  }
  show(local, [optimistic], true)
  expect(editor()).toHaveValue('')
  const focusedEditor = editor()
  await user.type(focusedEditor, '下一条')
  const saved = { ...optimistic, id: 'saved-user', conversationId: 'saved' }
  show('saved', [saved], true)
  expect(editor()).toBe(focusedEditor)
  expect(editor()).toHaveFocus()
  expect(editor()).toHaveValue('下一条')
  show('b')
  expect(editor()).toHaveValue('')
  show('saved', [saved])
  expect(editor()).toHaveValue('下一条')
  await user.click(send())
  expect(props.onSend).toHaveBeenCalledTimes(2)
  show('b')
  show('saved', [saved])
  expect(editor()).toHaveValue('')
  show(local, [])
  expect(editor()).toHaveValue('')
})

it('does not adopt a local draft when opening a different saved chat', async () => {
  const { user, show } = setup('chat-local-2')
  await user.type(editor(), '仅限本地会话')
  show('b')
  expect(editor()).toHaveValue('')
  show('chat-local-2')
  expect(editor()).toHaveValue('仅限本地会话')
})

it('does not put a previous chat’s late send error or message into another editor', async () => {
  let reject!: () => void
  const { user, props, show } = setup()
  vi.mocked(props.onSend).mockReturnValueOnce(
    new Promise<void>((_, fail) => {
      reject = fail
    })
  )
  await user.type(editor(), '第一条')
  await user.click(send())
  show('b')
  await act(async () => reject())
  expect(editor()).toHaveValue('')
  expect(screen.queryByText('发送失败，请重试。')).not.toBeInTheDocument()
})

const attachments: Partial<AiWorkspaceProps> = {
  attachmentMode: () => 'text',
  isAuthenticated: true,
}
const note = new File(['材料'], '材料.md', { type: 'text/markdown' })
const picker = () => screen.getByLabelText('添加附件')
const pendingFile = () => screen.queryByRole('button', { name: '移除 材料.md' })
const ready = () => waitFor(() => expect(send()).toBeEnabled())

it('scopes even file-only drafts to their conversation and clears them across authentication changes', async () => {
  const { user, props, show } = setup('a', [message('a')], attachments)
  await user.upload(picker(), note)
  await screen.findByText(/最近 40 条消息/)
  expect(send()).toBeDisabled()
  show('b')
  expect(pendingFile()).toBeNull()
  show('a', [])
  expect(pendingFile()).toBeVisible()
  show('a')
  expect(pendingFile()).toBeVisible()
  await user.type(editor(), '总结')
  await ready()
  props.isAuthenticated = false
  show('a')
  expect(screen.queryByLabelText('添加附件')).toBeNull()
  expect(pendingFile()).toBeNull()
  fireEvent.drop(editor(), { dataTransfer: { files: [note] } })
  expect(pendingFile()).toBeNull()
  props.isAuthenticated = true
  show('a')
  expect(pendingFile()).toBeNull()
  expect(editor()).toHaveValue('')
})

it('restores a rejected first upload in the transcript and clears the retried files after acknowledgement', async () => {
  const local = 'chat-local-upload'
  const { user, props, show } = setup(local, [], attachments)
  let reject!: (reason: Error) => void
  vi.mocked(props.onSend).mockReturnValueOnce(
    new Promise<void>((_, fail) => {
      reject = fail
    })
  )
  await user.upload(picker(), note)
  await user.type(editor(), '解释材料')
  await ready()
  await user.click(send())
  const optimistic = {
    ...message(local, 'optimistic'),
    renderKey: 'optimistic',
  }
  show(local, [optimistic], true)
  expect(pendingFile()).toBeNull()
  expect(editor()).toHaveValue('')
  await act(async () =>
    reject(new AiComposerSubmitError('图片处理失败，请重试。'))
  )
  show(local, [optimistic])
  expect(screen.getByRole('alert')).toHaveTextContent('图片处理失败，请重试。')
  expect(editor()).toHaveValue('解释材料')
  expect(pendingFile()).toBeVisible()
  await ready()
  await user.click(send())
  expect(props.onSend).toHaveBeenCalledTimes(2)
  expect(props.onSend).toHaveBeenLastCalledWith(
    expect.objectContaining({
      markdown: '解释材料',
      modelId: 'model:model',
      files: [note],
    })
  )
  show('saved', [{ ...optimistic, conversationId: 'saved', id: 'server-user' }])
  expect(screen.queryByRole('alert')).toBeNull()
  expect(editor()).toHaveValue('')
  expect(pendingFile()).toBeNull()
  show('b')
  show('saved')
  expect(pendingFile()).toBeNull()
  show(local, [])
  expect(pendingFile()).toBeNull()
})

it('routes late failures back to the originating draft without replacing newer input', async () => {
  const { user, props, show } = setup('a', [message('a')], attachments)
  let reject!: (error: Error) => void
  vi.mocked(props.onSend).mockReturnValueOnce(
    new Promise<void>((_, fail) => {
      reject = fail
    })
  )
  await user.upload(picker(), note)
  await user.type(editor(), '第一条')
  await ready()
  await user.click(send())
  await user.type(editor(), '第二条')
  show('b')
  await act(async () => reject(new Error('sensitive response')))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(editor()).toHaveValue('')
  expect(pendingFile()).toBeNull()
  show('a')
  expect(screen.getByRole('alert')).toHaveTextContent('发送失败，请重试。')
  expect(screen.queryByText(/sensitive/)).toBeNull()
  expect(editor()).toHaveValue('第二条')
  expect(pendingFile()).toBeNull()
  await user.click(screen.getByRole('button', { name: '找回发送失败的问题' }))
  expect(editor()).toHaveValue('第一条')
  expect(pendingFile()).toBeVisible()
  await user.click(screen.getByRole('button', { name: '切换草稿' }))
  expect(editor()).toHaveValue('第二条')
  expect(pendingFile()).toBeNull()
})

it('never includes unsent files in message editing or retry callbacks', async () => {
  const { user, props } = setup('a', [message('a')], {
    ...attachments,
    onRetry: vi.fn(),
    runState: {
      status: 'error',
      code: 'FAILED',
      message: '重试这一轮',
      retryable: true,
    },
  })
  await user.upload(picker(), note)
  await user.click(screen.getByRole('button', { name: '重试' }))
  expect(props.onRetry).toHaveBeenCalledWith()
  await user.click(screen.getByRole('button', { name: '编辑消息' }))
  const edit = screen.getByRole('textbox', { name: '编辑消息内容' })
  await user.clear(edit)
  await user.type(edit, '编辑旧消息')
  await user.click(screen.getByRole('button', { name: '保存编辑' }))
  expect(props.onEditMessage).toHaveBeenCalledWith(
    'a',
    '编辑旧消息',
    'model:model'
  )
  expect(props.onSend).not.toHaveBeenCalled()
  expect(pendingFile()).toBeVisible()
})

it('recovers the original attachment when a retry fails after more typing', async () => {
  const { user } = setup('a', [message('a')], {
    ...attachments,
    onRetry: vi.fn().mockRejectedValue(new AiComposerSubmitError('图片已关闭')),
    runState: {
      status: 'error',
      message: '发送中断',
      retryable: true,
      retryDraft: { markdown: '原问题', files: [note], modelId: 'model:model' },
    },
  })
  await user.type(editor(), '保留下一条')
  await user.click(screen.getByRole('button', { name: '重试' }))
  expect(editor()).toHaveValue('保留下一条')
  await user.click(
    await screen.findByRole('button', { name: '找回发送失败的问题' })
  )
  expect(editor()).toHaveValue('原问题')
  expect(pendingFile()).toBeVisible()
})
