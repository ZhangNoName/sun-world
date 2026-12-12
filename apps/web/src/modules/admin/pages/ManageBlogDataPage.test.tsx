import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'

import { setLocale } from '@/i18n'
import {
  deleteBlog,
  fetchArchivedBlogs,
  fetchBlogPage,
  setBlogArchived,
} from '@/modules/blog/api'
import { invalidateBlogStats } from '@/modules/blog/authoring'
import type { BlogListResponse, BlogRawItem } from '@/modules/blog/types'
import ManageBlogDataPage from './ManageBlogDataPage'

const loadMetadata = vi.hoisted(() => vi.fn<() => Promise<void>>())
vi.mock('@/modules/blog/api', () => ({
  deleteBlog: vi.fn(),
  fetchArchivedBlogs: vi.fn(),
  fetchBlogPage: vi.fn(),
  setBlogArchived: vi.fn(),
}))
vi.mock('@/modules/blog/authoring', () => ({
  DraftList: () => <span>草稿</span>,
  invalidateBlogStats: vi.fn(),
  useBlogBaseData: () => ({
    loadBlogBaseData: loadMetadata,
    categoryList: [{ id: 3, name: '前端' }],
    tagList: [{ id: 9, name: '应用' }],
  }),
}))

const article: BlogRawItem = {
  id: 7,
  revision: 0,
  title: '公开文章',
  abstract: '',
  author: '作者',
  category: 3,
  tag: [9],
  byte_num: 100,
  comment_num: 4,
  view_num: 50,
}
const archived = {
  ...article,
  id: 8,
  title: '归档文章',
  revision: 15,
  archived_at: '2026-12-12T08:05:00Z',
}
function page(list: BlogRawItem[], total = list.length): BlogListResponse {
  return { list, total, page: 1, page_size: 10 }
}

const published = vi.mocked(fetchBlogPage)
const archive = vi.mocked(fetchArchivedBlogs)
const change = vi.mocked(setBlogArchived)
const remove = vi.mocked(deleteBlog)

function Location() {
  const location = useLocation()
  return (
    <span>
      {location.pathname}
      {location.search}
    </span>
  )
}
function setup() {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <ManageBlogDataPage />
      <Location />
    </MemoryRouter>
  )
  return user
}
function button(name: string) {
  return screen.getByRole('button', { name })
}

beforeEach(() => {
  vi.resetAllMocks()
  loadMetadata.mockResolvedValue(undefined)
  published.mockResolvedValue(page([article]))
  archive.mockResolvedValue(page([archived]))
  change.mockResolvedValue(null)
  remove.mockResolvedValue(undefined)
})
afterEach(async () => {
  await act(() => setLocale('zh'))
})

it('keeps metadata, drafts, create and edit routes on the published list', async () => {
  const user = setup()
  expect(await screen.findByText(article.title)).toBeVisible()
  const table = within(screen.getByRole('table'))
  expect(table.queryByRole('checkbox')).not.toBeInTheDocument()
  expect(table.getAllByRole('columnheader')[0]).toHaveTextContent('标题')
  expect(table.getAllByRole('cell')[0]).toHaveTextContent(article.title)
  expect(screen.getByText('应用')).toBeVisible()
  expect(screen.getByText('前端')).toBeVisible()
  expect(screen.getByText('草稿')).toBeVisible()
  expect(published).toHaveBeenCalledWith(
    1,
    10,
    { keyword: '', sortOrder: 'desc', sortBy: 'updated_at' },
    expect.any(AbortSignal)
  )
  await user.click(button('编辑'))
  expect(screen.getByText('/write?article=7')).toBeVisible()
  await user.click(button('新建文章'))
  expect(screen.getByText('/write')).toBeVisible()
})

it('supports keyboard cancellation and archives once with revision zero', async () => {
  const pending = Promise.withResolvers<null>()
  change.mockReturnValueOnce(pending.promise)
  const user = setup()
  const trigger = await screen.findByRole('button', { name: '归档' })
  trigger.focus()
  await user.keyboard('{Enter}')
  const dialog = await screen.findByRole('dialog', { name: '归档' })
  expect(dialog).toHaveTextContent('公开文章')
  expect(dialog).toHaveTextContent('访客无法查看文章')
  expect(dialog).toHaveTextContent('原链接')
  await user.keyboard('{Escape}')
  expect(change).not.toHaveBeenCalled()
  await waitFor(() => expect(trigger).toHaveFocus())
  await user.click(trigger)
  published.mockResolvedValueOnce(page([]))
  await user.click(button('确认归档'))
  expect(change).toHaveBeenCalledWith(7, true, 0)
  expect(button('确认归档')).toBeDisabled()
  await user.keyboard('{Enter}{Escape}')
  expect(change).toHaveBeenCalledOnce()
  expect(screen.getByRole('dialog')).toBeVisible()
  await act(async () => pending.resolve(null))
  expect(invalidateBlogStats).toHaveBeenCalledOnce()
  expect(await screen.findByText('文章已归档。')).toBeVisible()
  expect(screen.queryByText(article.title)).not.toBeInTheDocument()
  expect(published).toHaveBeenCalledTimes(2)
})

it('searches and paginates the archive, confirms public access, then corrects the emptied page', async () => {
  archive.mockResolvedValue(page([archived], 11))
  const user = setup()
  await user.click(button('已归档'))
  await screen.findByText(archived.title)
  expect(button('已归档')).toHaveAttribute('aria-pressed', 'true')
  expect(
    within(screen.getByRole('table')).queryByRole('checkbox')
  ).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '编辑' })).not.toBeInTheDocument()
  expect(screen.getByText('归档时间')).toBeVisible()
  expect(
    screen.getByText(new Date(archived.archived_at).toLocaleString())
  ).toBeVisible()
  await user.type(
    screen.getByRole('textbox', { name: '关键词' }),
    ' 文章 {Enter}'
  )
  expect(archive).toHaveBeenLastCalledWith(
    1,
    10,
    { keyword: '文章' },
    expect.any(AbortSignal)
  )
  await user.click(button('2'))
  expect(archive).toHaveBeenLastCalledWith(
    2,
    10,
    { keyword: '文章' },
    expect.any(AbortSignal)
  )
  await user.click(button('恢复公开'))
  expect(await screen.findByRole('dialog')).toHaveTextContent('文章将重新公开')
  archive
    .mockResolvedValueOnce(page([], 10))
    .mockResolvedValueOnce(
      page([{ ...archived, id: 9, title: '另一篇文章' }], 10)
    )
  await user.click(button('确认恢复公开'))
  expect(change).toHaveBeenCalledWith(8, false, 15)
  expect(await screen.findByText('另一篇文章')).toBeVisible()
  expect(
    archive.mock.calls.slice(-2).map(([page, , query]) => [page, query])
  ).toEqual([
    [2, { keyword: '文章' }],
    [1, { keyword: '文章' }],
  ])
  expect(invalidateBlogStats).toHaveBeenCalledOnce()
})

it.each([false, true])(
  'confirms irreversible deletion against the displayed revision (archived=%s)',
  async (isArchived) => {
    const user = setup()
    if (isArchived) await user.click(button('已归档'))
    await user.click(await screen.findByRole('button', { name: '删除' }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('无法在后台恢复')
    expect(remove).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: '确认删除' }))
    const target = isArchived ? archived : article
    expect(remove).toHaveBeenCalledWith(target.id, target.revision)
    expect(change).not.toHaveBeenCalled()
    expect(invalidateBlogStats).toHaveBeenCalledOnce()
  }
)

it('requires a fresh confirmation after a conflict and never reuses an old one with a new revision', async () => {
  const fresh = Promise.withResolvers<BlogListResponse>()
  published
    .mockResolvedValueOnce(page([article]))
    .mockReturnValueOnce(fresh.promise)
  remove.mockRejectedValueOnce({ status: 409 })
  const user = setup()
  await user.click(await screen.findByRole('button', { name: '删除' }))
  await user.click(button('确认删除'))
  expect(remove).toHaveBeenCalledWith(7, 0)
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '文章已变更或已移除'
  )
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(button('删除')).toBeDisabled()
  expect(invalidateBlogStats).not.toHaveBeenCalled()
  await act(async () =>
    fresh.resolve(page([{ ...article, revision: 2, title: '更新后的文章' }]))
  )
  expect(remove).toHaveBeenCalledOnce()
  await user.click(button('删除'))
  expect(await screen.findByRole('dialog')).toHaveTextContent('更新后的文章')
  await user.click(button('确认删除'))
  expect(remove).toHaveBeenLastCalledWith(7, 2)
})

it('dismisses old confirmation when a locale update reloads the list', async () => {
  const user = setup()
  await user.click(await screen.findByRole('button', { name: '归档' }))
  expect(await screen.findByRole('dialog')).toHaveTextContent(article.title)
  published.mockResolvedValue(
    page([{ ...article, title: 'New version', revision: 4 }])
  )
  await act(() => setLocale('en'))
  expect(await screen.findByText('New version')).toBeVisible()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(change).not.toHaveBeenCalled()
  await user.click(button('Archive'))
  await user.click(button('Confirm archive'))
  expect(change).toHaveBeenCalledWith(7, true, 4)
})

it('does not write without a revision and blocks stale actions when a refresh fails', async () => {
  const incomplete = { ...article }
  Reflect.deleteProperty(incomplete, 'revision')
  published
    .mockResolvedValueOnce(page([incomplete]))
    .mockRejectedValueOnce(new Error('raw'))
  const user = setup()
  await user.click(await screen.findByRole('button', { name: '归档' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('缺少文章版本信息')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await user.click(button('刷新'))
  expect(await screen.findByText('无法加载数据')).toBeVisible()
  expect(button('删除')).toBeDisabled()
  expect(button('归档')).toBeDisabled()
  await user.click(button('刷新'))
  expect(button('归档')).toBeEnabled()
  expect(change).not.toHaveBeenCalled()
  expect(remove).not.toHaveBeenCalled()
})

it('lets operators switch during loading and ignores slow results from the previous list', async () => {
  const old = Promise.withResolvers<BlogListResponse>()
  published.mockReturnValueOnce(old.promise)
  archive.mockRejectedValueOnce(new Error('raw'))
  const user = setup()
  await user.click(button('已归档'))
  expect(published.mock.calls[0][3]?.aborted).toBe(true)
  expect(await screen.findByRole('alert')).toHaveTextContent('无法加载数据')
  await user.click(button('重试'))
  expect(await screen.findByText(archived.title)).toBeVisible()
  await act(async () => old.resolve(page([article])))
  expect(screen.queryByText(article.title)).not.toBeInTheDocument()
  expect(button('恢复公开')).toBeEnabled()
  expect(screen.queryByText(/raw/)).not.toBeInTheDocument()
})

it('uses English for retryable failures and keeps the confirmed target', async () => {
  await setLocale('en')
  change.mockRejectedValueOnce(new Error('raw failure'))
  const user = setup()
  await user.click(button('Archived'))
  await user.click(await screen.findByRole('button', { name: 'Publish again' }))
  expect(await screen.findByRole('dialog')).toHaveTextContent('public again')
  await user.click(button('Confirm publication'))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The action failed.'
  )
  expect(invalidateBlogStats).not.toHaveBeenCalled()
  expect(screen.queryByText(/raw/)).not.toBeInTheDocument()
  await user.click(button('Confirm publication'))
  expect(change.mock.calls).toEqual([
    [8, false, 15],
    [8, false, 15],
  ])
  expect(await screen.findByText('Article published again.')).toBeVisible()
})

it.each([
  [{ status: 422 }, /归档正文不可用/],
  [{ status: 422, code: 'BLOG_IMAGE_UNAVAILABLE' }, /插图不可用.*重新上传原图/],
] as const)(
  'explains why the archive cannot be restored for %o',
  async (error, message) => {
    archive.mockResolvedValue(page([archived], 1))
    change.mockRejectedValueOnce(error)
    const user = setup()
    await user.click(button('已归档'))
    await user.click(await screen.findByRole('button', { name: '恢复公开' }))
    await user.click(button('确认恢复公开'))
    expect(await screen.findByText(message)).toBeVisible()
    expect(invalidateBlogStats).not.toHaveBeenCalled()
  }
)
