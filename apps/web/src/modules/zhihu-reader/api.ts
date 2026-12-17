export type Answer = {
  id: string
  question: string
  title: string
  author: string | null
  url: string
  votes: number | null
  comments: number | null
  time: string
  content: string
  fetched: number
  favorite: number | null
}

export type CommentItem = {
  id?: string
  author: string
  content: string
  likes: number | null
  created: number | null
  replies: CommentItem[]
}

export type Discussion = { fetched: number; items: CommentItem[] }
type Responses = {
  answers: Answer[]
  favorite: { favorite: number | null }
  question: { question: string; count: number }
  comments: Discussion
}

export async function request<K extends keyof Responses>(
  route: K,
  body: Record<string, unknown> = {},
  signal?: AbortSignal
): Promise<Responses[K]> {
  const token = document.querySelector<HTMLMetaElement>(
    'meta[name="reader-token"]'
  )?.content
  if (!token) throw new Error('请在本机阅读库中打开此页面')
  const response = await fetch('/api/' + route, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', 'X-Reader': token },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error('无法连接本机阅读库，请重新启动 zhihu reader')
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || '本机阅读库暂时不可用')
  return result
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : '读取失败，请重试'
}
export const count = (n: number | null) =>
  n == null ? '—' : n.toLocaleString('zh-CN')
export const dateTime = (n: number) =>
  new Date(n).toLocaleString('zh-CN', { hour12: false })
