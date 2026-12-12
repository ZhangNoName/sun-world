import { messageText } from '@sun-world/ai-ui'
import { downloadUrl } from '@/util/function'
import { fetchAiConversation } from './api'
import { mapMessage } from './composables/chatMessages'

/** Download only saved questions and replies from one revision, independent of the visible window. */
export async function exportConversation(
  id: string,
  revision: number,
  signal: AbortSignal
) {
  let before: number | undefined
  const pages: Blob[] = []
  let title = ''
  do {
    signal.throwIfAborted()
    const page = await fetchAiConversation(id, signal, {
      before,
      revision,
      limit: 100,
    })
    signal.throwIfAborted()
    if (!page || page.id !== id || !page.messages) throw new Error()
    if (page.history_pending || page.history_revision !== revision)
      throw Object.assign(new Error(), { status: 409 })

    if (!before) title = page.title.replace(/\s+/g, ' ').trim() || '新对话'
    const parts: string[] = []
    let last = 0
    for (const item of page.messages) {
      if (
        item.conversation_id !== id ||
        item.sequence <= last ||
        (before && item.sequence >= before)
      )
        throw new Error()
      last = item.sequence
      if (item.role !== 'assistant' && item.role !== 'user') continue
      const text = messageText(mapMessage(item))
      if (!text.trim()) continue
      parts.push(
        item.role === 'user' ? '## 我\n\n' : '## 助手\n\n',
        text,
        '\n\n'
      )
      for (const file of item.attachments ?? []) {
        const safeName = file.filename.replace(/[\\`*_{}[\]()<>!#|]/g, '\\$&')
        parts.push('附件 ' + safeName + '（' + file.size + ' 字节）\n\n')
      }
    }
    if (
      page.next_before != null &&
      page.next_before !== page.messages[0]?.sequence
    )
      throw new Error()
    pages.push(new Blob(parts))
    before = page.next_before ?? undefined
  } while (before)

  const file = new Blob(['# ', title, '\n\n', ...pages.reverse()], {
    type: 'text/markdown;charset=utf-8',
  })
  const name = Array.from(title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'))
    .slice(0, 55)
    .join('')
  const url = URL.createObjectURL(file)
  try {
    downloadUrl(url, '聊天-' + name + '.md')
  } finally {
    URL.revokeObjectURL(url)
  }
}
