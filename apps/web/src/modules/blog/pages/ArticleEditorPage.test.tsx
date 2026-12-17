import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import {
  fetchBlogById,
  fetchBlogCategories,
  fetchBlogTags,
  fetchDraft,
  fetchScheduling,
  scheduleDraft,
  saveDraft,
} from '../api'
import type { BlogDetail, DraftDetail } from '../types'
import { ArticleEditorPage } from './ArticleEditorPage'

vi.mock('../api')
vi.mock('@/shared/markdown/SunMarkdownEditor', () => ({ default: () => null }))
vi.mock('@/shared/markdown', () => ({
  SunMarkdownEditor: () => null,
  SunMarkdownPreview: ({ content }: { content: string }) => <p>{content}</p>,
}))
vi.mock('@/store/auth', () => {
  const state = {
    user: { name: '林', roles: [{ code: 'admin' }] },
    sessionRevision: 1,
  }
  return {
    useAuthStore: (select: (value: typeof state) => unknown) => select(state),
  }
})

const doc = {
  title: '原稿',
  content: '正文',
  category: 1,
  author: '林',
  abstract: '',
  tag: [2, 99],
}
const draft: DraftDetail = {
  draft_id: 'original',
  title: doc.title,
  document: doc,
  revision: 1,
  published_revision: 0,
  schedule_attempts: 0,
  publication_state: 'unpublished' as const,
  blog_id: null,
  base_revision: null,
  updated_at: '2026-12-12',
}
const article: BlogDetail = {
  ...doc,
  id: 1,
  revision: 0,
  byte_num: 2,
  view_num: 0,
  comment_num: 0,
  created_at: '2026-12-12',
  updated_at: '2026-12-12',
}

function openEditor(entry: string) {
  const router = createMemoryRouter(
    [{ path: '/write', element: <ArticleEditorPage /> }],
    { initialEntries: [entry] }
  )
  render(<RouterProvider router={router} />)
  return router
}
afterEach(() => vi.unstubAllGlobals())
beforeEach(() => {
  // The test environment mixes jsdom AbortSignals with Node's Request.
  vi.stubGlobal(
    'Request',
    class extends Request {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(input, { ...init, signal: undefined })
      }
    }
  )
  vi.resetAllMocks()
  vi.mocked(fetchBlogCategories).mockResolvedValue([{ id: 1, name: '技术' }])
  vi.mocked(fetchBlogTags).mockResolvedValue([{ id: 2, name: '开发' }])
  vi.mocked(fetchDraft).mockResolvedValue(draft)
  vi.mocked(saveDraft).mockImplementation(async (id, payload) => ({
    ...draft,
    draft_id: id,
    ...payload,
    revision: payload.expected_revision + 1,
  }))
})

it('discards late article responses and lets the author remove a retired tag', async () => {
  let resolve!: (value: BlogDetail) => void
  vi.mocked(fetchBlogById).mockReturnValueOnce(
    new Promise((done) => {
      resolve = done
    })
  )
  const router = openEditor('/write?article=1')
  await waitFor(() => expect(fetchBlogById).toHaveBeenCalledWith('1'))
  await act(() => router.navigate('/write?draft=original'))
  fireEvent.click(await screen.findByRole('button', { name: /移除失效标签/ }))
  await act(async () => resolve({ ...article, title: '过期响应' }))
  expect(screen.getByLabelText('文章标题')).toHaveValue('原稿')
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  await screen.findByText('草稿已保存，仅自己可见')
  expect(saveDraft).toHaveBeenCalledWith(
    'original',
    expect.objectContaining({ document: { ...doc, tag: [2] } })
  )
})

it('keeps ongoing edits when autosave finishes, replacing the URL only after all edits are saved', async () => {
  let finish!: (value: DraftDetail) => void
  vi.mocked(fetchBlogById).mockResolvedValueOnce(article)
  vi.mocked(saveDraft).mockReturnValueOnce(
    new Promise((done) => {
      finish = done
    })
  )
  const router = openEditor('/write?article=1')
  const title = await screen.findByLabelText('文章标题')
  fireEvent.change(title, { target: { value: '第一版' } })
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  fireEvent.change(title, { target: { value: '最新输入' } })
  await act(async () =>
    finish({
      ...draft,
      draft_id: vi.mocked(saveDraft).mock.calls[0][0],
      blog_id: 1,
      base_revision: 0,
      document: { ...doc, title: '第一版' },
    })
  )
  expect(router.state.location.search).toBe('?article=1')
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  await waitFor(() =>
    expect(router.state.location.search).toBe(
      '?draft=' + vi.mocked(saveDraft).mock.calls[0][0]
    )
  )
  expect(router.state.historyAction).toBe('REPLACE')
  expect(screen.getByLabelText('文章标题')).toHaveValue('最新输入')
  expect(fetchDraft).not.toHaveBeenCalled()
})

it('moves the URL to the fork when retaining a conflicting local draft', async () => {
  vi.mocked(saveDraft).mockRejectedValueOnce({ status: 409 })
  const router = openEditor('/write?draft=original')
  fireEvent.change(await screen.findByLabelText('文章标题'), {
    target: { value: '我的副本' },
  })
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  fireEvent.click(
    await screen.findByRole('button', { name: '保留我的内容为新草稿' })
  )
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  await waitFor(() => expect(saveDraft).toHaveBeenCalledTimes(2))
  const id = vi.mocked(saveDraft).mock.calls[1][0]
  await waitFor(() => expect(router.state.location.search).toBe('?draft=' + id))
  expect(id).not.toBe('original')
  expect(screen.getByLabelText('文章标题')).toHaveValue('我的副本')
})

it('checks availability, rejects past dates, locks scheduled content and lets the author cancel', async () => {
  const when = new Date('2099-01-01T12:30')
  vi.mocked(fetchScheduling)
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true)
  vi.mocked(scheduleDraft)
    .mockResolvedValueOnce({
      ...draft,
      revision: 2,
      scheduled_at: when.toISOString(),
    })
    .mockResolvedValueOnce({ ...draft, revision: 3 })
  openEditor('/write?draft=original')
  fireEvent.click(await screen.findByRole('button', { name: '定时发布' }))
  await screen.findByText(/当前服务未启用定时发布/)
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  const date = await screen.findByLabelText('发布时间')
  fireEvent.change(date, { target: { value: '2001-01-01T12:00' } })
  fireEvent.click(screen.getByRole('button', { name: '确认定时发布' }))
  await screen.findByText('请选择有效的未来时间。')
  expect(scheduleDraft).not.toHaveBeenCalled()
  fireEvent.change(date, { target: { value: '2099-01-01T12:30' } })
  expect(screen.getByText(/使用本地时区/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '确认定时发布' }))
  await screen.findByRole('button', { name: '刷新发布状态' })
  expect(scheduleDraft).toHaveBeenCalledWith('original', 1, when.toISOString())
  expect(screen.queryByLabelText('文章标题')).not.toBeInTheDocument()
  expect(screen.getByText('正文')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '取消定时' }))
  expect(await screen.findByLabelText('文章标题')).toHaveValue('原稿')
  expect(scheduleDraft).toHaveBeenLastCalledWith('original', 2, null)
  expect(saveDraft).not.toHaveBeenCalled()
})

it('reads a scheduled receipt on refresh without replaying a write', async () => {
  vi.mocked(fetchDraft)
    .mockResolvedValueOnce({ ...draft, scheduled_at: '2099-04-01T00:00:00Z' })
    .mockResolvedValueOnce({
      ...draft,
      published_revision: 1,
      blog_id: 42,
      base_revision: 0,
      publication_state: 'current',
    })
  openEditor('/write?draft=original')
  fireEvent.click(await screen.findByRole('button', { name: '刷新发布状态' }))
  await screen.findByText('已公开')
  expect(screen.getByRole('link', { name: '查看公开版' })).toHaveAttribute(
    'href',
    '/blog/42'
  )
  expect(scheduleDraft).not.toHaveBeenCalled()
  expect(saveDraft).not.toHaveBeenCalled()
})

it('hides a stale public link and creates an independent private draft from archived content', async () => {
  vi.mocked(fetchDraft).mockResolvedValueOnce({
    ...draft,
    published_revision: 1,
    blog_id: 42,
    base_revision: 0,
    publication_state: 'archived',
  })
  const router = openEditor('/write?draft=original')
  await screen.findByText('原文章已归档')
  expect(screen.queryByText('已公开')).not.toBeInTheDocument()
  expect(screen.queryByText('查看公开版')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '另存为新文章' }))
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  await waitFor(() =>
    expect(saveDraft).toHaveBeenCalledWith(
      expect.not.stringMatching('original'),
      {
        expected_revision: 0,
        blog_id: null,
        base_revision: null,
        document: doc,
      }
    )
  )
  const id = vi.mocked(saveDraft).mock.calls[0][0]
  await waitFor(() => expect(router.state.location.search).toBe('?draft=' + id))
})
