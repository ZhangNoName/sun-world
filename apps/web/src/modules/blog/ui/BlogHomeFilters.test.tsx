import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as viewport from '@/shared/browser/viewport'
import { useBlogBaseData } from '../composables/useBlogBaseData'
import { BlogHomeFeed } from './BlogHomeFeed'

vi.mock('../composables/useBlogBaseData')
const fetchBlogPage = vi.hoisted(() => vi.fn())
vi.mock('../api', () => ({ fetchBlogPage }))

it('combines category and tag shortcuts, accesses all tags and clears only the filters', async () => {
  fetchBlogPage.mockResolvedValue({ list: [], total: 0 })
  vi.mocked(useBlogBaseData).mockReturnValue({
    tagList: Array.from({ length: 13 }, (_, i) => ({
      id: i + 1,
      name: '标签' + (i + 1),
    })),
    categoryList: [{ id: 35, name: '技术' }],
    stats: undefined,
    statsFailed: false,
    loaded: true,
    loading: false,
    loadBlogBaseData: vi.fn().mockResolvedValue(undefined),
  })
  vi.spyOn(viewport, 'useViewportWidth').mockReturnValue(390)
  const user = userEvent.setup()
  render(<BlogHomeFeed />)
  const button = (name: string) => screen.getByRole('button', { name })
  const query = () => fetchBlogPage.mock.calls.at(-1)?.[2]
  const select = async (name: string, option: string) => {
    await user.click(screen.getByRole('combobox', { name }))
    await user.click(await screen.findByRole('option', { name: option }))
  }
  expect(button('切换为瀑布流布局')).toBeDisabled()
  expect(screen.queryByRole('button', { name: '标签13' })).toBeNull()
  await user.click(button('打开搜索'))
  const search = screen.getByRole('searchbox', { name: '搜索博客' })
  await user.click(button('切换为浏览量最高排序'))
  await user.type(search, 'React')
  await select('文章分类', '技术')
  await user.click(button('标签1'))
  expect(button('标签1')).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('combobox', { name: '文章标签' })).toHaveTextContent(
    '标签1'
  )
  const expected = {
    keyword: 'React',
    sortBy: 'view_num',
    sortOrder: 'desc',
    categoryId: 35,
    tagId: 1,
  }
  expect(query()).toEqual(expected)
  await user.click(button('标签1'))
  expect(query()).toEqual({ ...expected, tagId: null })
  await select('文章标签', '标签13')
  expect(query()).toEqual({ ...expected, tagId: 13 })
  await select('文章分类', '全部分类')
  expect(query()).toEqual({ ...expected, categoryId: null, tagId: 13 })
  await select('文章标签', '全部标签')
  expect(button('清除筛选')).toBeDisabled()
  await user.click(button('标签2'))
  await select('文章分类', '技术')
  expect(screen.getByText('没有符合条件的文章')).toBeVisible()
  await user.click(button('清除筛选'))
  expect(query()).toEqual({ ...expected, categoryId: null, tagId: null })
  expect(search).toHaveValue('React')
  expect(button('标签2')).toHaveAttribute('aria-pressed', 'false')
})
