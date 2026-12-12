import { act, renderHook } from '@testing-library/react'

import { fetchBlogCategories, fetchBlogStats, fetchBlogTags } from '../api'
import { invalidateBlogStats, useBlogBaseData } from './useBlogBaseData'

vi.mock('../api')

it('shares concurrent metadata requests and retries only the failed resource', async () => {
  const categories = [{ id: 3, name: '技术' }]
  const tags = [{ id: 9, name: 'React' }]
  const stats = {
    blog_count: 1,
    category_count: 1,
    tag_count: 1,
    total_view_num: 2,
  }
  vi.mocked(fetchBlogCategories).mockResolvedValue(categories)
  vi.mocked(fetchBlogTags).mockResolvedValue(tags)
  vi.mocked(fetchBlogStats)
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValue(stats)
  const feed = renderHook(useBlogBaseData)
  const sidebar = renderHook(useBlogBaseData)
  await act(async () => {
    const results = await Promise.allSettled([
      feed.result.current.loadBlogBaseData(),
      sidebar.result.current.loadBlogBaseData(),
    ])
    expect(results.map(({ status }) => status)).toEqual([
      'rejected',
      'rejected',
    ])
  })
  expect(feed.result.current.categoryList).toEqual(categories)
  expect(sidebar.result.current.tagList).toEqual(tags)
  expect(feed.result.current.loaded).toBe(false)
  await act(() => feed.result.current.loadBlogBaseData())
  expect(fetchBlogCategories).toHaveBeenCalledTimes(1)
  expect(fetchBlogTags).toHaveBeenCalledTimes(1)
  expect(fetchBlogStats).toHaveBeenCalledTimes(2)
  expect(feed.result.current.stats).toEqual(stats)
  expect(feed.result.current.loaded).toBe(true)
})

it('refreshes mounted readers after a visit, ignoring stale requests finishing later', async () => {
  invalidateBlogStats()
  const stats = {
    blog_count: 2,
    category_count: 1,
    tag_count: 1,
    total_view_num: 43,
  }
  let finish!: (value: typeof stats) => void
  vi.mocked(fetchBlogCategories).mockResolvedValue([])
  vi.mocked(fetchBlogTags).mockResolvedValue([])
  vi.mocked(fetchBlogStats)
    .mockClear()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    .mockResolvedValue(stats)
  const reader = renderHook(useBlogBaseData)
  const other = renderHook(useBlogBaseData)
  let pending!: Promise<void>
  act(() => {
    pending = reader.result.current.loadBlogBaseData()
  })
  await act(async () => invalidateBlogStats())
  expect(reader.result.current.stats).toEqual(stats)
  expect(other.result.current.stats).toEqual(stats)
  await act(async () => {
    finish({ ...stats, total_view_num: 42 })
    await pending
  })
  expect(reader.result.current.stats).toEqual(stats)
  expect(fetchBlogStats).toHaveBeenCalledTimes(2)
})
