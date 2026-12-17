import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { ReaderApp } from './ReaderApp'
import { request, type Answer } from './api'

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  request: vi.fn(),
}))

const row: Answer = {
  id: '501',
  question: '123',
  title: '怎样看收藏？',
  author: '小林',
  content: '正文里的关键词',
  votes: 10,
  comments: 3,
  time: '今天',
  url: 'https://www.zhihu.com/question/123/answer/501',
  fetched: 1000,
  favorite: null,
}
afterEach(() => {
  vi.resetAllMocks()
  history.replaceState(null, '', '/')
})

it('keeps filtering local and restores all answers when clearing the search', async () => {
  const user = userEvent.setup()
  vi.mocked(request).mockResolvedValueOnce([
    row,
    { ...row, id: '502', author: '小张', content: '另一篇', favorite: 42 },
  ])
  render(<ReaderApp />)
  const search = await screen.findByRole('searchbox')
  await screen.findByRole('heading', { name: row.title })
  expect(screen.getAllByRole('article')).toHaveLength(1)
  expect(screen.getByText('2 条回答')).toBeInTheDocument()
  expect(screen.queryByRole('region', { name: '阅读回答' })).toBeNull()
  await user.type(search, '另一篇')
  expect(screen.getByText('1 条回答')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /查看回答/ }))
  expect(screen.getAllByRole('article')).toHaveLength(1)
  await user.click(screen.getByRole('button', { name: '阅读小张的回答' }))
  expect(
    within(screen.getByRole('region', { name: '阅读回答' })).getByText('小张')
  ).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '下一篇' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: '返回' }))
  await user.click(await screen.findByRole('button', { name: '问题列表' }))
  const restored = await screen.findByRole('searchbox')
  expect(restored).toHaveValue('另一篇')
  await user.type(restored, '无匹配')
  await user.click(screen.getByRole('button', { name: '清除筛选' }))
  expect(restored).toHaveValue('')
  await user.click(screen.getByRole('button', { name: /我的收藏/ }))
  expect(location.hash).toBe('#favorites')
  expect(screen.getByText('1 条回答')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /查看回答/ }))
  expect(screen.getAllByRole('article')).toHaveLength(1)
  await user.click(screen.getByRole('button', { name: '阅读小张的回答' }))
  expect(screen.getByRole('button', { name: '已收藏' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(request).toHaveBeenCalledTimes(1)
})

it('groups by question ID and limits navigation to answers for that question', async () => {
  const user = userEvent.setup()
  vi.mocked(request).mockResolvedValueOnce([
    row,
    { ...row, id: '502', question: '124', author: '小何' },
    { ...row, id: '503', author: '小张' },
  ])
  render(<ReaderApp />)
  const cards = await screen.findAllByRole('article')
  expect(cards).toHaveLength(2)
  expect(within(cards[0]).getByText('2 条回答')).toBeInTheDocument()
  expect(within(cards[1]).getByText('1 条回答')).toBeInTheDocument()
  await user.click(within(cards[0]).getByRole('button'))
  expect(screen.getAllByRole('article')).toHaveLength(2)
  expect(screen.queryByText('小何')).toBeNull()
  await user.click(screen.getByRole('button', { name: '阅读小林的回答' }))
  await user.click(screen.getByRole('button', { name: '下一篇' }))
  expect(
    within(screen.getByRole('article')).getByText('小张')
  ).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '下一篇' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: '返回' }))
  expect(
    await screen.findByRole('button', { name: '阅读小林的回答' })
  ).toHaveFocus()
  await user.click(screen.getByRole('button', { name: '问题列表' }))
  expect(
    (await screen.findAllByRole('button', { name: /查看回答/ }))[0]
  ).toHaveFocus()
})

it('reports library errors and provides a recovery action', async () => {
  vi.mocked(request).mockRejectedValueOnce(new Error('阅读库无法连接'))
  render(<ReaderApp />)
  expect(await screen.findByText('阅读库无法连接')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '重新连接' })).toBeEnabled()
})
