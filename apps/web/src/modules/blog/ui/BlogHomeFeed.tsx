import { SwInput } from '@sun-world/ui/sw-input'
import { useEffect, useMemo, useRef, useState } from 'react'
import { SunIcon } from '@sun-world/icons/react'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { SwSelect } from '@sun-world/ui/sw-select'
import { LoadingSkeleton } from '@sun-world/ui/loading-skeleton'
import { toast } from '@sun-world/ui/toast'

import { useViewportWidth } from '@/shared/browser/viewport'
import { useBlogBaseData } from '../composables/useBlogBaseData'
import { useBlogList } from '../composables/useBlogList'
import type { BlogFilters, BlogSortBy, BlogSortOrder } from '../types'
import { BlogCard } from './BlogCard'
import { BlogWaterfall } from './BlogWaterfall'
import '../styles/blog-experience.css'

const SORT_OPTIONS = [
  { value: 'updated_at:desc', label: '最新优先' },
  { value: 'view_num:desc', label: '浏览量最高' },
  { value: 'updated_at:asc', label: '最早优先' },
]

function filterOptions(label: string, items: { id: number; name: string }[]) {
  return [
    { value: '', label },
    ...items.map(({ id, name }) => ({ value: String(id), label: name })),
  ]
}

export function BlogHomeFeed() {
  const { tagList, categoryList, loadBlogBaseData } = useBlogBaseData(false)
  const blog = useBlogList(tagList, categoryList, 12)
  const { loadFirstPage: loadInitialPage } = blog
  const [keyword, setKeyword] = useState('')
  const [sort, setSort] = useState('updated_at:desc')
  const [searchOpen, setSearchOpen] = useState(false)
  const [mode, setMode] = useState<'list' | 'waterfall'>('list')
  const width = useViewportWidth()
  const loaderRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void loadBlogBaseData().catch(() => toast.error('获取博客基础数据失败'))
  }, [loadBlogBaseData])
  useEffect(() => {
    void loadInitialPage().catch(() => toast.error('获取博客列表失败'))
  }, [loadInitialPage])

  useEffect(() => {
    if (width <= 695) setMode('list')
  }, [width])

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus()
  }, [searchOpen])

  useEffect(() => {
    if (
      !loaderRef.current ||
      !blog.hasMore ||
      blog.loading ||
      blog.failedPage !== null
    )
      return
    const loader = loaderRef.current
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting)
          void blog.loadMore().catch(() => toast.error('加载更多失败'))
      },
      {
        root: loader.closest('.app-container'),
        rootMargin: '480px 0px',
      }
    )
    observer.observe(loader)
    return () => observer.disconnect()
  }, [
    blog.hasMore,
    blog.items.length,
    blog.loadMore,
    blog.loading,
    blog.failedPage,
  ])

  const apply = (filters: BlogFilters, error = '筛选失败', order = sort) => {
    const [sortBy, sortOrder] = order.split(':') as [BlogSortBy, BlogSortOrder]
    void blog
      .updateQuery({ keyword, sortBy, sortOrder, ...filters })
      .catch(() => toast.error(error))
  }

  const nextSort =
    SORT_OPTIONS[
      (SORT_OPTIONS.findIndex((option) => option.value === sort) + 1) %
        SORT_OPTIONS.length
    ]
  const nextMode = mode === 'list' ? 'waterfall' : 'list'

  const categories = useMemo(
    () => filterOptions('全部分类', categoryList),
    [categoryList]
  )
  const tags = useMemo(() => filterOptions('全部标签', tagList), [tagList])
  const shortcuts = useMemo(
    () =>
      Array.from(new Map(tagList.map((tag) => [tag.name, tag])).values()).slice(
        0,
        12
      ),
    [tagList]
  )
  const filtered = blog.categoryId != null || blog.tagId != null
  return (
    <main className="blog-feed" id="articles">
      {shortcuts.length > 0 && (
        <section className="summary-card" aria-label="快捷标签">
          {shortcuts.map(({ id, name }) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant={blog.tagId === id ? 'default' : 'outline'}
              aria-pressed={blog.tagId === id}
              onClick={() => apply({ tagId: blog.tagId === id ? null : id })}
              title={name}
            >
              <span className="truncate">{name}</span>
            </Button>
          ))}
        </section>
      )}
      <section className="query-panel blog-toolbar" aria-label="博客筛选">
        {(filtered || categoryList.length > 0 || tagList.length > 0) && (
          <div className="blog-toolbar__filters">
            <SwSelect
              label="文章分类"
              hideVisibleLabel
              options={categories}
              disabled={!categoryList.length && blog.categoryId == null}
              value={String(blog.categoryId ?? '')}
              onValueChange={(value) =>
                apply({ categoryId: value ? Number(value) : null })
              }
            />
            <SwSelect
              label="文章标签"
              hideVisibleLabel
              options={tags}
              disabled={!tagList.length && blog.tagId == null}
              value={String(blog.tagId ?? '')}
              onValueChange={(value) =>
                apply({ tagId: value ? Number(value) : null })
              }
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!filtered}
              onClick={() => apply({ categoryId: null, tagId: null })}
            >
              清除筛选
            </Button>
          </div>
        )}
        <div
          className="blog-toolbar__actions"
          role="group"
          aria-label="文章工具"
        >
          <div
            className={`blog-toolbar__search${
              searchOpen ? ' blog-toolbar__search--open' : ''
            }`}
          >
            <SwInput
              ref={searchInputRef}
              label="搜索博客"
              hideVisibleLabel
              value={keyword}
              tabIndex={searchOpen ? undefined : -1}
              aria-hidden={!searchOpen}
              onValueChange={setKeyword}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing)
                  apply({}, '搜索失败')
                if (event.key === 'Escape') setSearchOpen(false)
              }}
              type="search"
              placeholder="搜索标题或摘要"
            />
          </div>
          <Button
            className="blog-toolbar__action"
            type="button"
            size="icon"
            variant="outline"
            aria-label={searchOpen ? '关闭搜索' : '打开搜索'}
            title={searchOpen ? '关闭搜索' : '打开搜索'}
            aria-expanded={searchOpen}
            onClick={() => setSearchOpen((open) => !open)}
          >
            <SunIcon name="search" />
          </Button>
          <Button
            className="blog-toolbar__action"
            type="button"
            size="icon"
            variant="outline"
            aria-label={`切换为${nextSort.label}排序`}
            title={`切换为${nextSort.label}排序`}
            onClick={() => {
              setSort(nextSort.value)
              apply({}, '排序失败', nextSort.value)
            }}
          >
            <SunIcon name="arrow-up-down" />
          </Button>
          <Button
            className="blog-toolbar__action"
            type="button"
            size="icon"
            variant="outline"
            aria-label={`切换为${nextMode === 'list' ? '列表' : '瀑布流'}布局`}
            title={`切换为${nextMode === 'list' ? '列表' : '瀑布流'}布局`}
            disabled={width <= 695}
            onClick={() => setMode(nextMode)}
          >
            <SunIcon name={nextMode === 'list' ? 'list' : 'columns'} />
          </Button>
        </div>
      </section>
      {blog.loading && blog.items.length === 0 ? (
        <LoadingSkeleton lines={4} />
      ) : null}
      {blog.failedPage !== null ? (
        <div role="alert">
          {blog.failedPage === 1 ? '文章列表加载失败。' : '下一页加载失败。'}
          <Button
            variant="outline"
            onClick={() =>
              void (
                blog.failedPage === 1 ? blog.loadFirstPage() : blog.loadMore()
              ).catch(() => toast.error('文章列表加载失败'))
            }
          >
            重试
          </Button>
        </div>
      ) : null}
      {!blog.loading && blog.failedPage === null && blog.items.length === 0 ? (
        <p className="empty-state">
          {filtered || blog.keyword ? '没有符合条件的文章' : '暂时没有文章'}
        </p>
      ) : null}
      {mode === 'waterfall' ? (
        <BlogWaterfall list={blog.items} columnCount={width <= 1024 ? 2 : 3} />
      ) : (
        <section className="blog-list">
          {blog.items.map((item) => (
            <BlogCard key={item.id} {...item} />
          ))}
        </section>
      )}
      <div
        ref={loaderRef}
        className="blog-feed__load-sentinel"
        role="status"
        aria-live="polite"
      >
        {blog.loading && blog.items.length > 0 ? (
          <span className="blog-feed__loading-more">正在加载更多…</span>
        ) : null}
        {!blog.hasMore && blog.items.length > 0 ? (
          <span>已经到底了</span>
        ) : null}
      </div>
    </main>
  )
}
