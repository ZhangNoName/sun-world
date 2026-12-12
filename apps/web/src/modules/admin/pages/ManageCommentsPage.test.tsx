import { StrictMode } from 'react'
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { components } from '@sun-world/contracts'
import { SwButton } from '@sun-world/ui/sw-button'

import { setLocale } from '@/i18n'
import { fetchAdminComments, reviewAdminComment } from '../product-api'
import ManageCommentsPage from './ManageCommentsPage'

vi.mock('../product-api')

const list = vi.mocked(fetchAdminComments)
const review = vi.mocked(reviewAdminComment)
type Comment = components['schemas']['AdminComment']
const comment: Comment = {
  id: 7,
  blog_id: 1,
  author_name: 'Reader',
  content: 'Review me',
  status: 'pending',
  created_at: '2026-09-07T00:00:00Z',
  article_title: '夏季随笔',
  archived: false,
  article_available: true,
  review_version: 0,
}
function page(items: Comment[], total = items.length, number = 1, size = 10) {
  return { items, total, page: number, page_size: size }
}
function deferred<T>() {
  let resolve!: (result: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { resolve, promise }
}
function CurrentUrl() {
  return <output aria-label="query">{useLocation().search}</output>
}
function Article() {
  const navigate = useNavigate()
  return <SwButton onClick={() => void navigate(-1)}>返回</SwButton>
}
function query() {
  return Object.fromEntries(
    new URLSearchParams(screen.getByLabelText('query').textContent ?? '')
  )
}
function show(query = '', strict = false) {
  const body = (
    <MemoryRouter initialEntries={['/manage/content/comments' + query]}>
      <CurrentUrl />
      <Routes>
        <Route
          path="/manage/content/comments"
          element={<ManageCommentsPage />}
        />
        <Route path="/blog/:id" element={<Article />} />
      </Routes>
    </MemoryRouter>
  )
  return render(strict ? <StrictMode>{body}</StrictMode> : body)
}
const button = (name: string) => screen.getByRole('button', { name })
async function choose(label: string, value: string) {
  await userEvent.click(screen.getByRole('combobox', { name: label }))
  await userEvent.click(await screen.findByRole('option', { name: value }))
}

beforeEach(() => {
  vi.resetAllMocks()
  list.mockResolvedValue(page([comment]))
  review.mockImplementation(async (_, status) => ({ ...comment, status }))
})
afterEach(async () => {
  await act(() => setLocale('zh'))
})

it('loads the default pending queue in StrictMode, submits exactly once with version zero and returns focus', async () => {
  const task = deferred<Comment>()
  review.mockImplementationOnce(() => task.promise)
  show('?status=pending', true)
  expect(await screen.findByText('Review me')).toBeVisible()
  expect(list).toHaveBeenCalledWith(1, 10, 'pending', expect.any(AbortSignal))
  expect(list.mock.calls[0][3]?.aborted).toBe(true)
  expect(screen.getByText('共 1 条')).toBeVisible()
  expect(
    screen.getByRole('link', { name: comment.article_title })
  ).toHaveAttribute('href', '/blog/1')
  const approve = button('通过')
  fireEvent.click(approve)
  fireEvent.click(approve)
  expect(review).toHaveBeenCalledOnce()
  expect(review).toHaveBeenCalledWith(7, 'approved', 0)
  expect(approve).toBeDisabled()
  expect(button('驳回')).toBeDisabled()
  expect(button('刷新')).toBeDisabled()
  list.mockResolvedValue(page([]))
  await act(async () => task.resolve({ ...comment, status: 'approved' }))
  expect(await screen.findByText('暂无此状态的评论。')).toBeVisible()
  expect(screen.getByText(/已通过评论/)).toHaveTextContent('#7')
  expect(screen.getByRole('heading', { level: 2 })).toHaveFocus()
  expect(screen.queryByText('Review me')).toBeNull()
})

it('expands full untrusted text with the keyboard and relabels the same queue in English', async () => {
  const user = userEvent.setup()
  const content = '<a href="/test">Example</a> ' + '语'.repeat(1900) + '尾部'
  list.mockResolvedValue(page([{ ...comment, content }]))
  show()
  const more = await screen.findByRole('button', { name: '展开全文' })
  expect(screen.queryByText(/尾部/)).toBeNull()
  expect(screen.queryByRole('link', { name: 'Example' })).toBeNull()
  more.focus()
  await user.keyboard('{Enter}')
  expect(screen.getByText(content)).toBeVisible()
  expect(button('收起全文')).toHaveFocus()
  await act(() => setLocale('en'))
  expect(button('Collapse comment')).toHaveAttribute('aria-expanded', 'true')
  expect(button('Approve')).toBeEnabled()
  expect(screen.getByText('1 comment')).toBeVisible()
  await user.keyboard('{Enter}')
  expect(screen.queryByText(/尾部/)).toBeNull()
  expect(button('Show full comment')).toHaveFocus()
  expect(list).toHaveBeenCalledOnce()
})

it('restricts archived and unreadable articles to rejection and prevents unversioned moderation', async () => {
  const invalid = { ...comment, id: 9, author_name: 'Legacy' }
  Reflect.deleteProperty(invalid, 'review_version')
  list.mockResolvedValueOnce(
    page([
      { ...comment, archived: true, article_available: false },
      {
        ...comment,
        id: 8,
        author_name: 'Other',
        article_available: false,
        review_version: 3,
      },
      invalid,
    ])
  )
  show()
  const archived = within(
    await screen.findByRole('article', { name: /Reader/ })
  )
  const missing = within(screen.getByRole('article', { name: /Other/ }))
  expect(archived.getByText(/文章已归档/)).toHaveTextContent(
    comment.article_title
  )
  expect(missing.getByText(/文章正文不可用/)).toBeVisible()
  for (const card of [archived, missing]) {
    expect(card.queryByRole('link')).toBeNull()
    expect(card.queryByRole('button', { name: '通过' })).toBeNull()
    expect(card.getByRole('button', { name: '驳回' })).toBeEnabled()
  }
  const unversioned = within(screen.getByRole('article', { name: /Legacy/ }))
  expect(unversioned.getByText(/缺少审核版本/)).toBeVisible()
  expect(unversioned.queryByRole('button')).toBeNull()
  fireEvent.click(missing.getByRole('button', { name: '驳回' }))
  await screen.findByText(/已驳回评论/)
  expect(review).toHaveBeenCalledWith(8, 'rejected', 3)
})

it('disables a stale decision after a concurrent edit, refreshes, then uses the updated version', async () => {
  review.mockRejectedValueOnce({ status: 409 })
  show()
  fireEvent.click(await screen.findByRole('button', { name: '通过' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('已被其他人审核')
  expect(button('通过')).toBeDisabled()
  expect(button('驳回')).toBeDisabled()
  list.mockResolvedValueOnce(
    page([{ ...comment, content: 'New version', review_version: 4 }])
  )
  fireEvent.click(button('刷新'))
  await screen.findByText('New version')
  expect(screen.queryByRole('alert')).toBeNull()
  list.mockResolvedValueOnce(page([]))
  fireEvent.click(button('驳回'))
  await screen.findByText(/暂无此状态/)
  expect(review).toHaveBeenLastCalledWith(7, 'rejected', 4)
})

it('removes every link and approval for the unavailable article on 422 and keeps rejection available', async () => {
  list.mockResolvedValueOnce(
    page([
      comment,
      { ...comment, id: 8, review_version: 3 },
      { ...comment, id: 9, blog_id: 2, article_title: 'Other' },
    ])
  )
  review.mockRejectedValueOnce({ status: 422 })
  show()
  const first = within(await screen.findByRole('article', { name: /#7/ }))
  const second = within(screen.getByRole('article', { name: /#8/ }))
  fireEvent.click(first.getByRole('button', { name: '通过' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/可驳回这条评论/)
  for (const card of [first, second]) {
    expect(card.queryByRole('button', { name: '通过' })).toBeNull()
    expect(card.queryByRole('link')).toBeNull()
    expect(card.getByRole('button', { name: '驳回' })).toBeEnabled()
  }
  expect(button('通过')).toBeEnabled()
  expect(screen.getByRole('link')).toHaveAttribute('href', '/blog/2')
  list.mockResolvedValueOnce(page([]))
  fireEvent.click(second.getByRole('button', { name: '驳回' }))
  await screen.findByText(/暂无此状态/)
  expect(review).toHaveBeenLastCalledWith(8, 'rejected', 3)
})

it.each([
  [404, '已被移除'],
  [503, '操作失败'],
] as const)(
  'shows a safe notice after %s and requires a refresh',
  async (status, message) => {
    review.mockRejectedValueOnce(Object.assign(new Error('secret'), { status }))
    show()
    fireEvent.click(await screen.findByRole('button', { name: '驳回' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.queryByText('secret')).toBeNull()
    expect(button('通过')).toBeDisabled()
    list.mockResolvedValueOnce(page([]))
    fireEvent.click(button('刷新'))
    await screen.findByText(/暂无此状态/)
    expect(screen.queryByRole('alert')).toBeNull()
  }
)

it('distinguishes unavailable and stale reads, preserves rows and blocks writes until a successful retry', async () => {
  list.mockRejectedValueOnce(new Error('raw text'))
  show()
  expect(await screen.findByRole('alert')).toHaveTextContent('评论加载失败')
  expect(screen.queryByText('共 0 条')).toBeNull()
  expect(screen.queryByText(/暂无此状态/)).toBeNull()
  fireEvent.click(button('重试'))
  await screen.findByText('Review me')
  list.mockRejectedValueOnce(new Error('raw text'))
  fireEvent.click(button('刷新'))
  expect(await screen.findByRole('alert')).toHaveTextContent('上次加载的数据')
  expect(screen.getByText('Review me')).toBeVisible()
  expect(button('通过')).toBeDisabled()
  fireEvent.click(button('重试'))
  await waitFor(() => expect(button('通过')).toBeEnabled())
  expect(review).not.toHaveBeenCalled()
})

it('does not re-offer a completed moderation when fetching the new queue fails', async () => {
  show()
  const approve = await screen.findByRole('button', { name: '通过' })
  list.mockRejectedValueOnce(new Error('raw'))
  fireEvent.click(approve)
  expect(await screen.findByRole('alert')).toHaveTextContent('评论加载失败')
  expect(screen.getByText(/已通过评论/)).toHaveTextContent('#7')
  expect(screen.queryByText('Review me')).toBeNull()
  list.mockResolvedValueOnce(page([]))
  fireEvent.click(button('重试'))
  await screen.findByText(/暂无此状态/)
  expect(review).toHaveBeenCalledOnce()
})

it('returns to the previous server page after moderating its last remaining comment', async () => {
  list
    .mockResolvedValueOnce(page([comment], 11))
    .mockResolvedValueOnce(
      page([{ ...comment, id: 12, content: 'Last', review_version: 8 }], 11, 2)
    )
    .mockResolvedValueOnce(page([comment], 10))
  show()
  fireEvent.click(await screen.findByRole('button', { name: '下一页' }))
  await screen.findByText('Last')
  expect(button('下一页')).toBeDisabled()
  fireEvent.click(button('通过'))
  expect(await screen.findByText('共 10 条')).toBeVisible()
  expect(screen.queryByRole('navigation')).toBeNull()
  expect(screen.getByText(/已通过评论/)).toHaveTextContent('#12')
  expect(query().page).toBe('1')
  expect(review).toHaveBeenCalledWith(12, 'approved', 8)
  expect(list.mock.calls.map(([number]) => number)).toEqual([1, 2, 1])
})

it('keeps the confirmation and query when a concurrent review also empties the previous page', async () => {
  list
    .mockResolvedValueOnce(
      page([{ ...comment, status: 'approved' }], 41, 3, 20)
    )
    .mockResolvedValueOnce(page([], 0, 2, 20))
    .mockResolvedValueOnce(page([], 0, 1, 20))
  show('?status=approved&page=3&pageSize=20&from=dashboard')
  fireEvent.click(await screen.findByRole('button', { name: '驳回' }))
  await screen.findByText(/暂无此状态/)
  expect(screen.getByText(/已驳回评论/)).toHaveTextContent('#7')
  expect(query()).toEqual({
    status: 'approved',
    page: '1',
    pageSize: '20',
    from: 'dashboard',
  })
  expect(list.mock.calls.map(([n]) => n)).toEqual([3, 2, 1])
  expect(review).toHaveBeenCalledOnce()
})

it('restores status, page and page size after visiting an article with one request per navigation', async () => {
  list.mockImplementation(async (number, size, status) =>
    page([{ ...comment, status }], 42, number, size)
  )
  show('?from=dashboard')
  await screen.findByText('Review me')
  await choose('状态', '已通过')
  await choose('每页条数', '20 条/页')
  fireEvent.click(await screen.findByRole('button', { name: '下一页' }))
  await screen.findByText('2 / 3')
  const expected = {
    status: 'approved',
    page: '2',
    pageSize: '20',
    from: 'dashboard',
  }
  expect(query()).toEqual(expected)
  fireEvent.click(screen.getByRole('link', { name: comment.article_title }))
  fireEvent.click(await screen.findByRole('button', { name: '返回' }))
  await screen.findByText('2 / 3')
  expect(query()).toEqual(expected)
  expect(list.mock.calls.map(([n, size, status]) => [n, size, status])).toEqual(
    [
      [1, 10, 'pending'],
      [1, 10, 'approved'],
      [1, 20, 'approved'],
      [2, 20, 'approved'],
      [2, 20, 'approved'],
    ]
  )
})

it('corrects malformed query values before sending one request', async () => {
  show('?page=-2&pageSize=3&status=other&from=dashboard')
  await screen.findByText('Review me')
  expect(query()).toEqual({
    status: 'pending',
    page: '1',
    pageSize: '10',
    from: 'dashboard',
  })
  expect(list).toHaveBeenCalledOnce()
  expect(list).toHaveBeenCalledWith(1, 10, 'pending', expect.any(AbortSignal))
})

it('ignores a late page after filter changes and keeps the three review states separate', async () => {
  const later = deferred<ReturnType<typeof page>>()
  list
    .mockResolvedValueOnce(page([comment], 12))
    .mockImplementationOnce(() => later.promise)
    .mockResolvedValueOnce(
      page([{ ...comment, status: 'approved', content: 'Visible' }])
    )
    .mockResolvedValueOnce(
      page([{ ...comment, status: 'rejected', content: 'Rejected' }])
    )
  show('?status=pending&from=dashboard')
  fireEvent.click(await screen.findByRole('button', { name: '下一页' }))
  await choose('状态', '已通过')
  await screen.findByText('Visible')
  expect(screen.getByLabelText('query')).toHaveTextContent(
    'status=approved&from=dashboard'
  )
  expect(list.mock.calls[1][3]?.aborted).toBe(true)
  await act(async () =>
    later.resolve(page([{ ...comment, content: 'Outdated' }], 12, 2))
  )
  expect(screen.queryByText('Outdated')).toBeNull()
  expect(button('驳回')).toBeEnabled()
  expect(screen.queryByRole('button', { name: '通过' })).toBeNull()
  await choose('状态', '已驳回')
  await screen.findByText('Rejected')
  expect(button('通过')).toBeEnabled()
  expect(screen.queryByRole('button', { name: '驳回' })).toBeNull()
  expect(list.mock.calls.map(([n, , status]) => [n, status])).toEqual([
    [1, 'pending'],
    [2, 'pending'],
    [1, 'approved'],
    [1, 'rejected'],
  ])
})

it('reloads the last valid page when another reviewer empties a page, then changes page size from page one', async () => {
  list
    .mockResolvedValueOnce(page([comment], 21))
    .mockResolvedValueOnce(page([], 10, 2))
    .mockResolvedValueOnce(page([{ ...comment, content: 'Corrected' }], 21))
    .mockResolvedValueOnce(
      page([{ ...comment, content: 'Larger page' }], 21, 1, 20)
    )
  show()
  fireEvent.click(await screen.findByRole('button', { name: '下一页' }))
  await screen.findByText('Corrected')
  expect(query().page).toBe('1')
  await choose('每页条数', '20 条/页')
  await screen.findByText('Larger page')
  expect(list.mock.calls.map(([n, size]) => [n, size])).toEqual([
    [1, 10],
    [2, 10],
    [1, 10],
    [1, 20],
  ])
})
