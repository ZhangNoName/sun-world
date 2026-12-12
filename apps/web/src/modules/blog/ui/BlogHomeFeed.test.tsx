import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => (key === 'readMore' ? '阅读更多' : key),
  }),
}))
import { useBlogBaseData } from '../composables/useBlogBaseData'
import { useBlogList } from '../composables/useBlogList'
import type { BlogCardProps } from '../types'
import { BlogCard } from './BlogCard'
import { BlogHomeFeed } from './BlogHomeFeed'

vi.mock('../composables/useBlogBaseData')
vi.mock('../composables/useBlogList')

describe('BlogHomeFeed', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.mocked(useBlogBaseData).mockReturnValue({
      tagList: [],
      categoryList: [],
      stats: {
        blog_count: 0,
        category_count: 0,
        tag_count: 0,
        total_view_num: 0,
      },
      loading: false,
      statsFailed: false,
      loaded: false,
      loadBlogBaseData: vi.fn().mockResolvedValue(undefined),
    })
  })

  it('keeps the compact toolbar labelled without visible field labels', () => {
    vi.mocked(useBlogList).mockReturnValue({
      items: [],
      loading: false,
      total: 0,
      failedPage: null,
      hasMore: false,
      keyword: '',
      sortBy: 'updated_at',
      sortOrder: 'desc',
      loadFirstPage: vi.fn().mockResolvedValue(undefined),
      loadMore: vi.fn().mockResolvedValue(undefined),
      updateQuery: vi.fn().mockResolvedValue(undefined),
    })

    render(<BlogHomeFeed />)

    expect(screen.getByRole('button', { name: '打开搜索' })).toBeVisible()
    expect(
      screen.getByRole('button', { name: '切换为浏览量最高排序' })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: '切换为瀑布流布局' })
    ).toBeVisible()
    expect(screen.queryByRole('searchbox', { name: '搜索博客' })).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('opens search, cycles sorting and toggles the article layout', async () => {
    const updateQuery = vi.fn().mockResolvedValue(undefined)
    vi.mocked(useBlogList).mockReturnValue({
      items: [],
      loading: false,
      total: 0,
      failedPage: null,
      hasMore: false,
      keyword: '',
      sortBy: 'updated_at',
      sortOrder: 'desc',
      loadFirstPage: vi.fn().mockResolvedValue(undefined),
      loadMore: vi.fn().mockResolvedValue(undefined),
      updateQuery,
    })
    render(<BlogHomeFeed />)
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: '打开搜索' }))
    const search = screen.getByRole('searchbox', { name: '搜索博客' })
    expect(search).toHaveFocus()
    expect(search.closest('.blog-toolbar__search')).toHaveClass(
      'blog-toolbar__search--open'
    )

    await user.type(search, 'React{Enter}')
    expect(updateQuery).toHaveBeenLastCalledWith({
      keyword: 'React',
      sortBy: 'updated_at',
      sortOrder: 'desc',
    })

    await user.click(
      screen.getByRole('button', { name: '切换为浏览量最高排序' })
    )
    expect(updateQuery).toHaveBeenLastCalledWith({
      keyword: 'React',
      sortBy: 'view_num',
      sortOrder: 'desc',
    })

    await user.click(screen.getByRole('button', { name: '切换为瀑布流布局' }))
    expect(screen.getByRole('button', { name: '切换为列表布局' })).toBeVisible()
  })

  it('makes the entire card the direct detail link', () => {
    vi.mocked(useBlogList).mockReturnValue({
      items: [
        {
          id: 10,
          title: '图搜索入门',
          abstract: '图搜索训练可达性与层次关系。',
          publishTime: '2026-07-20',
          lastUpdateTime: '2026-07-20',
          tags: ['算法基础'],
          byteNum: 1024,
          commentNum: 2,
        },
      ],
      loading: false,
      total: 1,
      failedPage: null,
      hasMore: false,
      keyword: '',
      sortBy: 'updated_at',
      sortOrder: 'desc',
      loadFirstPage: vi.fn().mockResolvedValue(undefined),
      loadMore: vi.fn().mockResolvedValue(undefined),
      updateQuery: vi.fn().mockResolvedValue(undefined),
    })

    render(
      <MemoryRouter>
        <BlogHomeFeed />
      </MemoryRouter>
    )

    const card = screen.getByRole('link', { name: '图搜索入门' })
    expect(card).toHaveClass('z-blog-card')
    expect(card).toHaveAttribute('href', '/blog/10')
    expect(screen.queryByText('阅读更多')).toBeNull()
  })

  it('loads the next page automatically near the scroll-container bottom', async () => {
    const loadMore = vi.fn().mockResolvedValue(undefined)
    const observe = vi.fn()
    const disconnect = vi.fn()
    let callback: IntersectionObserverCallback | undefined
    let options: IntersectionObserverInit | undefined

    class IntersectionObserverMock implements IntersectionObserver {
      readonly root: Element | Document | null = null
      readonly rootMargin = '0px'
      readonly thresholds = [0]

      constructor(
        nextCallback: IntersectionObserverCallback,
        nextOptions?: IntersectionObserverInit
      ) {
        callback = nextCallback
        options = nextOptions
      }

      observe = observe
      unobserve = vi.fn()
      disconnect = disconnect
      takeRecords = () => []
    }

    vi.stubGlobal('IntersectionObserver', IntersectionObserverMock)
    const list: ReturnType<typeof useBlogList> = {
      items: [
        {
          id: 10,
          title: '图搜索入门',
          abstract: '图搜索训练可达性与层次关系。',
          publishTime: '2026-07-20',
          lastUpdateTime: '2026-07-20',
          tags: ['算法基础'],
          byteNum: 1024,
          commentNum: 2,
        },
      ],
      loading: false,
      total: 24,
      failedPage: null,
      hasMore: true,
      keyword: '',
      sortBy: 'updated_at',
      sortOrder: 'desc',
      loadFirstPage: vi.fn().mockResolvedValue(undefined),
      loadMore,
      updateQuery: vi.fn().mockResolvedValue(undefined),
    }
    vi.mocked(useBlogList).mockReturnValue(list)

    const { container, unmount, rerender } = render(
      <MemoryRouter>
        <div className="app-container">
          <BlogHomeFeed />
        </div>
      </MemoryRouter>
    )
    const scrollRoot = container.querySelector('.app-container')

    expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull()
    expect(options).toMatchObject({ root: scrollRoot, rootMargin: '480px 0px' })
    expect(observe).toHaveBeenCalledWith(
      container.querySelector('.blog-feed__load-sentinel')
    )

    await act(async () => {
      callback?.(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver
      )
      await Promise.resolve()
    })

    expect(loadMore).toHaveBeenCalledTimes(1)
    vi.mocked(useBlogList).mockReturnValue({
      ...list,
      failedPage: 2,
    })
    rerender(
      <MemoryRouter>
        <BlogHomeFeed />
      </MemoryRouter>
    )
    expect(disconnect).toHaveBeenCalledTimes(1)
    expect(observe).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alert')).toHaveTextContent('下一页加载失败')
    expect(screen.getByRole('link', { name: '图搜索入门' })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(loadMore).toHaveBeenCalledTimes(2)
    unmount()
  })
})

describe('BlogCard navigation semantics', () => {
  const item: BlogCardProps = {
    id: 10,
    title: '图搜索入门',
    abstract: '图搜索训练可达性与层次关系。',
    publishTime: '2026-07-20',
    lastUpdateTime: '2026-07-20',
    tags: ['算法基础'],
    byteNum: 1024,
    commentNum: 2,
  }

  it.each([
    ['click', async (link: HTMLElement) => userEvent.click(link)],
    [
      'Enter',
      async (link: HTMLElement) => {
        link.focus()
        await userEvent.keyboard('{Enter}')
      },
    ],
    [
      'Space',
      async (link: HTMLElement) => {
        link.focus()
        await userEvent.keyboard(' ')
      },
    ],
  ])('uses one link activation for %s', async (_method, activate) => {
    render(
      <MemoryRouter>
        <BlogCard {...item} />
      </MemoryRouter>
    )

    const link = screen.getByRole('link', { name: item.title })
    const clicks: Event[] = []
    const recordClick = (event: Event) => clicks.push(event)
    link.addEventListener('click', recordClick)

    await activate(link)

    expect(clicks).toHaveLength(1)
  })
})
