import { act, renderHook } from '@testing-library/react'

import {
  fetchBlogById,
  fetchDraft,
  publishDraft,
  saveDraft,
  scheduleDraft,
} from '../api'
import type { DraftDetail } from '../types'
import { fromArticle, fromDraft, type EditorSource } from '../editor-source'
import { useBlogAuthoring } from './useBlogAuthoring'

vi.mock('../api')

const doc = {
  title: '初稿',
  content: '春 天\n🌳',
  category: 3,
  tag: [2],
  author: '林',
  abstract: '摘要',
}
const initial: EditorSource = {
  document: doc,
  revision: 0,
  publishedRevision: 0,
  blogId: null,
  baseRevision: null,
}
const detail: DraftDetail = {
  document: doc,
  revision: 1,
  published_revision: 0,
  schedule_attempts: 0,
  publication_state: 'unpublished' as const,
  blog_id: null,
  base_revision: null,
  draft_id: 'draft-1',
  title: doc.title,
  updated_at: '2026-12-12',
}
const article = {
  ...doc,
  id: 42,
  revision: 1,
  view_num: 0,
  comment_num: 0,
  byte_num: 3,
  updated_at: '2026-12-12',
  created_at: '2026-12-12',
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(saveDraft).mockImplementation(async (id, payload) => ({
    ...detail,
    ...payload,
    draft_id: id,
    revision: payload.expected_revision + 1,
  }))
  vi.mocked(publishDraft).mockImplementation(async (id, revision) => ({
    ...detail,
    draft_id: id,
    revision,
    blog_id: 42,
    base_revision: revision - 1,
    published_revision: revision,
    publication_state: 'current' as const,
    tag: [2],
    category: 3,
  }))
})
afterEach(() => vi.useRealTimers())

it('autosaves incomplete drafts privately, retains edits during a save and validates publication', async () => {
  vi.useFakeTimers()
  let finish!: (draft: DraftDetail) => void
  vi.mocked(saveDraft).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  const { result } = renderHook(() => useBlogAuthoring(initial))
  expect(result.current.wordCount).toBe(3)
  act(() => result.current.edit({ category: null, content: '  ' }))
  await act(() => vi.advanceTimersByTimeAsync(1500))
  expect(saveDraft).toHaveBeenCalledTimes(1)
  act(() => result.current.edit({ content: '最新输入' }))
  await act(async () =>
    finish({ ...detail, document: { ...doc, category: null, content: '  ' } })
  )
  expect(result.current.doc.content).toBe('最新输入')
  expect(result.current.dirty).toBe(true)
  await act(() => vi.advanceTimersByTimeAsync(1500))
  expect(saveDraft).toHaveBeenCalledTimes(2)
  expect(result.current.dirty).toBe(false)
  await act(() => result.current.persist(true))
  expect(result.current.error).toContain('分类')
  act(() => result.current.edit({ category: 3, content: '\n ' }))
  await act(() => result.current.persist(true))
  expect(result.current.error).toContain('正文')
  expect(publishDraft).not.toHaveBeenCalled()
})

it('uses one draft through lost responses, double clicks, publication and further updates', async () => {
  vi.mocked(saveDraft).mockRejectedValueOnce(new Error('offline'))
  vi.mocked(publishDraft).mockRejectedValueOnce(new Error('response lost'))
  const { result } = renderHook(() => useBlogAuthoring(initial))
  act(() => result.current.edit({ title: '新文章' }))
  await act(async () => {
    await Promise.all([result.current.persist(), result.current.persist()])
  })
  expect(saveDraft).toHaveBeenCalledTimes(1)
  expect(result.current.error).toContain('保存')
  await act(() => result.current.persist(true))
  expect(result.current.error).toContain('发布')
  await act(() => result.current.persist(true))
  expect(result.current.published).toBe(true)
  act(() => result.current.edit({ title: '修订' }))
  await act(() => result.current.persist(true))
  const id = vi.mocked(saveDraft).mock.calls[0][0]
  expect(saveDraft).toHaveBeenLastCalledWith(id, {
    blog_id: 42,
    base_revision: 0,
    expected_revision: 1,
    document: { ...doc, title: '修订' },
  })
  expect(vi.mocked(publishDraft).mock.calls).toEqual([
    [id, 1],
    [id, 1],
    [id, 2],
  ])
  expect(result.current.source.blogId).toBe(42)
})

it('keeps a local copy and requires a deliberate rebase before publishing over a metadata change', async () => {
  vi.mocked(publishDraft).mockRejectedValueOnce({ status: 409 })
  vi.mocked(fetchDraft).mockResolvedValue({
    ...detail,
    blog_id: 42,
    base_revision: 1,
  })
  vi.mocked(fetchBlogById).mockResolvedValue({
    ...article,
    title: '另一个窗口',
    revision: 2,
  })
  const { result } = renderHook(() => useBlogAuthoring(fromArticle(article)))
  act(() => result.current.edit({ title: '我的标题' }))
  await act(() => result.current.persist(true))
  expect(result.current.doc.title).toBe('我的标题')
  expect(result.current.conflict?.latest.document.title).toBe('另一个窗口')
  await act(() => result.current.persist(true))
  expect(publishDraft).toHaveBeenCalledTimes(1)
  act(() => result.current.resolveConflict(true))
  await act(() => result.current.persist())
  expect(saveDraft).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.objectContaining({ base_revision: 2, blog_id: 42 })
  )
  expect(publishDraft).toHaveBeenCalledTimes(1)
})

it('forks unsent changes instead of overwriting another draft and accepts legacy unclassified articles', async () => {
  expect(fromArticle({ ...article, category: 0 }).document.category).toBeNull()
  vi.mocked(saveDraft).mockRejectedValueOnce({ status: 409 })
  vi.mocked(fetchDraft).mockResolvedValue({ ...detail, revision: 2 })
  const { result } = renderHook(() => useBlogAuthoring(fromDraft(detail)))
  act(() => result.current.edit({ content: '新内容' }))
  await act(() => result.current.persist())
  expect(result.current.conflict?.kind).toBe('draft')
  act(() => result.current.resolveConflict(true))
  await act(() => result.current.persist())
  expect(vi.mocked(saveDraft).mock.calls[1][0]).not.toBe(detail.draft_id)
  expect(vi.mocked(saveDraft).mock.calls[1][1].expected_revision).toBe(0)
  expect(result.current.doc.content).toBe('新内容')
})

it('keeps autosaving after publication validation fails', async () => {
  vi.useFakeTimers()
  const { result } = renderHook(() => useBlogAuthoring(initial))
  act(() => result.current.edit({ category: null }))
  await act(() => result.current.persist(true))
  await act(() => vi.advanceTimersByTimeAsync(1500))
  expect(saveDraft).toHaveBeenCalledTimes(1)
  expect(publishDraft).not.toHaveBeenCalled()
  expect(result.current.error).toContain('分类')
  expect(result.current.dirty).toBe(false)
})

it('identifies a public conflict after a no-op draft save returns the same revision', async () => {
  const saved = { ...detail, blog_id: 42, base_revision: 1 }
  vi.mocked(saveDraft).mockResolvedValueOnce(saved)
  vi.mocked(fetchDraft).mockResolvedValueOnce(saved)
  vi.mocked(publishDraft).mockRejectedValueOnce({ status: 409 })
  vi.mocked(fetchBlogById).mockResolvedValueOnce({ ...article, revision: 2 })
  const { result } = renderHook(() => useBlogAuthoring(fromDraft(saved)))
  act(() => result.current.edit({ title: doc.title }))
  await act(() => result.current.persist(true))
  expect(result.current.conflict?.kind).toBe('article')
  expect(result.current.conflict?.latest.baseRevision).toBe(2)
})

it('uses the published metadata ids when editing a newly created category and tag', async () => {
  const { result } = renderHook(() => useBlogAuthoring(initial))
  act(() =>
    result.current.edit({
      category: null,
      tag: [],
      new_category: '日记',
      new_tags: ['灵感'],
    })
  )
  await act(() => result.current.persist(true))
  expect(result.current.doc).toMatchObject({
    category: 3,
    tag: [2],
    new_category: null,
    new_tags: [],
  })
  expect(result.current.dirty).toBe(false)
})

it('confirms the saved revision once and reads back a schedule after a lost response', async () => {
  const scheduledAt = '2099-12-03T07:15:00.000Z'
  vi.mocked(scheduleDraft).mockRejectedValueOnce(new Error('response lost'))
  vi.mocked(fetchDraft).mockResolvedValueOnce({
    ...detail,
    revision: 2,
    scheduled_at: scheduledAt,
  })
  const { result } = renderHook(() => useBlogAuthoring(initial))
  await act(async () => {
    await Promise.all([
      result.current.persist({ scheduledAt }),
      result.current.persist({ scheduledAt }),
    ])
  })
  expect(scheduleDraft).toHaveBeenCalledTimes(1)
  expect(scheduleDraft).toHaveBeenCalledWith(expect.any(String), 1, scheduledAt)
  expect(result.current.error).toBe('')
  expect(result.current.scheduled).toBe(true)
  act(() => result.current.edit({ title: '不可更改' }))
  expect(result.current.doc.title).toBe(doc.title)
  expect(publishDraft).not.toHaveBeenCalled()
})

it('never treats an old publication receipt as the current public version', async () => {
  vi.mocked(publishDraft).mockResolvedValueOnce({
    ...detail,
    blog_id: 42,
    base_revision: 0,
    category: 3,
    tag: [2],
    published_revision: 1,
    publication_state: 'deleted',
  })
  const { result } = renderHook(() => useBlogAuthoring(fromDraft(detail)))
  await act(() => result.current.persist(true))
  expect(result.current.published).toBe(false)
  expect(result.current.source.publication?.publication_state).toBe('deleted')
})
