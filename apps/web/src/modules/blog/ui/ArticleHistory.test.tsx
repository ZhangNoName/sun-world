import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import {
  fetchBlogHistory,
  fetchBlogRevision,
  publishDraft,
  saveDraft,
} from '../api'
import ArticleHistory from './ArticleHistory'

vi.mock('../api')
const item = {
  revision: 0,
  title: '初版标题',
  author: '夏',
  updated_at: '2026-12-12T09:55:01',
}
const doc = {
  title: item.title,
  author: item.author,
  content: '旧正文',
  abstract: '旧摘要',
  category: 1,
  tag: [2],
}
const detail = { ...item, current_revision: 5, document: doc }
function Location() {
  return <p>{useLocation().search}</p>
}
function openHistory() {
  render(
    <MemoryRouter>
      <Routes>
        <Route
          path="/"
          element={
            <ArticleHistory
              blogId={8}
              categories={[{ id: 1, name: '技术' }]}
              tags={[{ id: 2, name: '博客' }]}
              disabled={false}
            />
          }
        />
        <Route path="/write" element={<Location />} />
      </Routes>
    </MemoryRouter>
  )
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(fetchBlogHistory).mockResolvedValue([item])
  vi.mocked(fetchBlogRevision).mockResolvedValue(detail)
})

it('restores a whole revision into a fresh draft and reuses its id if the response is lost', async () => {
  vi.mocked(saveDraft)
    .mockRejectedValueOnce(new Error('lost'))
    .mockImplementation(async (id, payload) => ({
      ...item,
      ...payload,
      revision: 1,
      published_revision: 0,
      schedule_attempts: 0,
      publication_state: 'unpublished' as const,
      draft_id: id,
    }))
  openHistory()
  fireEvent.click(await screen.findByRole('button', { name: /第 1 版/ }))
  expect(await screen.findByText(doc.content)).toBeVisible()
  expect(screen.getByText('标签 博客')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '恢复为新草稿' }))
  await screen.findByRole('alert')
  const id = vi.mocked(saveDraft).mock.calls[0][0]
  fireEvent.click(screen.getByRole('button', { name: '恢复为新草稿' }))
  expect(await screen.findByText('?draft=' + id)).toBeVisible()
  expect(saveDraft).toHaveBeenLastCalledWith(id, {
    expected_revision: 0,
    blog_id: 8,
    base_revision: 5,
    document: doc,
  })
  expect(publishDraft).not.toHaveBeenCalled()
})

it('retries a failed page without discarding newer entries and keeps a missing revision read-only', async () => {
  const page = Array.from({ length: 20 }, (_, i) => ({
    ...item,
    revision: 20 - i,
    title: '最近' + i,
  }))
  vi.mocked(fetchBlogHistory)
    .mockResolvedValueOnce(page)
    .mockRejectedValueOnce(new Error('offline'))
  vi.mocked(fetchBlogRevision).mockRejectedValueOnce(new Error('missing'))
  openHistory()
  fireEvent.click(await screen.findByRole('button', { name: '更早的版本' }))
  const retry = await screen.findByRole('button', { name: '重试' })
  expect(screen.getByText('最近0')).toBeVisible()
  fireEvent.click(retry)
  fireEvent.click(await screen.findByRole('button', { name: /第 1 版/ }))
  await waitFor(() =>
    expect(screen.getByRole('alert')).toHaveTextContent('无法读取')
  )
  expect(fetchBlogHistory).toHaveBeenLastCalledWith(8, 1)
  expect(screen.queryByRole('button', { name: '恢复为新草稿' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '返回列表' }))
  expect(screen.getByText('最近0')).toBeVisible()
  expect(screen.getByText(item.title)).toBeVisible()
})
