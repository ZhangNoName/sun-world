import { downloadUrl } from '@/util/function'
import { fetchAiConversation, type AiConversationResponse } from './api'
import { exportConversation } from './exportConversation'

vi.mock('./api')
vi.mock('@/util/function', () => ({ downloadUrl: vi.fn() }))

const fetchPage = vi.mocked(fetchAiConversation)
const create = vi.fn((_file: Blob) => 'blob:test')
const revoke = vi.fn()
const message = (sequence: number, text: string) => ({
  conversation_id: 'chat',
  sequence,
  id: 'msg' + sequence,
  role: 'user' as const,
  status: 'completed' as const,
  blocks: [{ type: 'text' as const, format: 'markdown' as const, text }],
})
const latest: NonNullable<AiConversationResponse> = {
  id: 'chat',
  title: '分析/笔记',
  history_revision: 8,
  next_before: 3,
  messages: [
    {
      ...message(3, '后来的提问'),
      attachments: [
        { filename: '表[1].md', size: 42, media_type: 'text/markdown' },
      ],
    },
    {
      ...message(4, '**可见的回答**'),
      role: 'assistant',
      blocks: [
        {
          type: 'custom',
          name: 'sun-world.reasoning-summary',
          payload: '不导出推理',
        },
        { type: 'text', format: 'markdown', text: '**可见的回答**' },
      ],
    },
    { ...message(5, '不导出工具参数'), role: 'tool' },
    { ...message(6, '不导出系统指令'), role: 'system' },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  fetchPage.mockReset()
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = create
      static revokeObjectURL = revoke
    }
  )
})
afterEach(() => vi.unstubAllGlobals())

it('exports all saved prompts and visible replies in order and releases the object URL', async () => {
  fetchPage.mockResolvedValueOnce(latest).mockResolvedValueOnce({
    ...latest,
    next_before: null,
    messages: [
      message(1, '最早的提问'),
      { ...message(2, '第一次回答'), role: 'assistant' },
    ],
  })
  const { signal } = new AbortController()
  await exportConversation('chat', 8, signal)
  expect(fetchPage).toHaveBeenLastCalledWith('chat', signal, {
    before: 3,
    revision: 8,
    limit: 100,
  })
  expect(downloadUrl).toHaveBeenCalledWith('blob:test', '聊天-分析_笔记.md')
  expect(revoke).toHaveBeenCalledWith('blob:test')
  const file = create.mock.calls[0][0]
  const reader = new FileReader()
  const body = await new Promise((resolve, reject) => {
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsText(file)
  })
  expect(body).toBe(
    '# 分析/笔记\n\n## 我\n\n最早的提问\n\n## 助手\n\n第一次回答\n\n## 我\n\n后来的提问\n\n附件 表\\[1\\].md（42 字节）\n\n## 助手\n\n**可见的回答**\n\n'
  )
})

it.each([
  { history_revision: 9 },
  { history_pending: true },
  { next_before: 4 },
  { id: 'other' },
])(
  'does not save a partial file when a page changes or cannot advance %o',
  async (change) => {
    fetchPage
      .mockResolvedValueOnce(latest)
      .mockResolvedValueOnce({ ...latest, ...change })
    await expect(
      exportConversation('chat', 8, new AbortController().signal)
    ).rejects.toThrow()
    expect(create).not.toHaveBeenCalled()
  }
)

it('discards a completed response if the user has already cancelled the download', async () => {
  const controller = new AbortController()
  fetchPage.mockResolvedValueOnce({ ...latest, next_before: null })
  const result = exportConversation('chat', 8, controller.signal)
  controller.abort()
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  expect(create).not.toHaveBeenCalled()
})
