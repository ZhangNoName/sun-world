import { act, renderHook } from '@testing-library/react'
import { vi } from 'vitest'

const { fetchBlogPage } = vi.hoisted(() => ({ fetchBlogPage: vi.fn() }))
vi.mock('../api', () => ({ fetchBlogPage }))

import { useBlogList } from './useBlogList'

describe('useBlogList', () => {
  beforeEach(() => fetchBlogPage.mockReset())
  it('waits for the first page before appending', async () => {
    const { result } = renderHook(() => useBlogList([], [], 2))
    await act(() => result.current.loadMore())
    expect(fetchBlogPage).not.toHaveBeenCalled()
    fetchBlogPage.mockResolvedValue({ list: [], total: 4 })
    await act(() => result.current.loadFirstPage())
    await act(() =>
      Promise.all([result.current.loadMore(), result.current.loadMore()]).then(
        () => undefined
      )
    )
    expect(fetchBlogPage.mock.calls.map(([page]) => page)).toEqual([1, 2])
  })

  it('keeps the latest search when a superseded request resolves late', async () => {
    let finish!: (response: unknown) => void
    fetchBlogPage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const { result } = renderHook(() => useBlogList([], []))
    let first!: Promise<void>
    act(() => {
      first = result.current.loadFirstPage()
    })
    fetchBlogPage.mockResolvedValueOnce({
      list: [{ id: 2, title: 'new' }],
      total: 1,
    })
    await act(() => result.current.updateQuery({ keyword: 'new' }))
    expect(fetchBlogPage.mock.calls[0][3].aborted).toBe(true)
    await act(async () => {
      finish({ list: [{ id: 1, title: 'old' }], total: 7 })
      await first
    })
    expect(result.current.keyword).toBe('new')
    expect(result.current.total).toBe(1)
    expect(result.current.items.map((item) => item.id)).toEqual(['2'])
  })

  it('maps labels and exhausts pagination without duplicate requests', async () => {
    fetchBlogPage.mockResolvedValueOnce({
      list: [
        {
          id: 1,
          title: 'React migration',
          abstract: 'body',
          tag: [2],
          category: 3,
          byte_num: 10,
          comment_num: 1,
          view_num: 2,
        },
      ],
      total: 1,
    })

    const { result, rerender } = renderHook(
      ({ ready }) =>
        useBlogList(
          ready ? [{ id: 2, name: 'frontend-basic-01' }] : [],
          ready ? [{ id: 3, name: 'Frontend' }] : [],
          12
        ),
      { initialProps: { ready: false } }
    )
    await act(() => result.current.loadFirstPage())
    expect(result.current.items[0].tags).toEqual([])
    rerender({ ready: true })
    expect(result.current.items[0]).toMatchObject({
      id: '1',
      tags: ['前端基础'],
      category: 'Frontend',
    })
    expect(result.current.hasMore).toBe(false)

    await act(() => result.current.loadMore())
    expect(fetchBlogPage).toHaveBeenCalledTimes(1)
  })
  it('exhausts candidate pages even when public bodies are missing', async () => {
    fetchBlogPage
      .mockResolvedValueOnce({ list: [], total: 3 })
      .mockResolvedValueOnce({
        list: [{ id: 3, title: 'Visible', abstract: 'body', tag: [] }],
        total: 3,
      })
    const { result } = renderHook(() => useBlogList([], [], 2))
    await act(() => result.current.loadFirstPage())
    expect(result.current.items).toEqual([])
    expect(result.current.hasMore).toBe(true)
    await act(() => result.current.loadMore())
    expect(result.current.items.map((item) => item.id)).toEqual(['3'])
    expect(result.current.hasMore).toBe(false)
    await act(() => result.current.loadMore())
    expect(fetchBlogPage).toHaveBeenCalledTimes(2)
  })
  it('preserves filters on search, sort, retry and append, and clears either selection explicitly', async () => {
    fetchBlogPage.mockResolvedValue({ list: [], total: 4 })
    const { result } = renderHook(() => useBlogList([], [], 2))
    await act(() => result.current.updateQuery({ categoryId: 3, tagId: 4 }))
    await act(() =>
      result.current.updateQuery({ keyword: '草稿', sortBy: 'view_num' })
    )
    await act(() => result.current.loadMore())
    await act(() => result.current.loadFirstPage())
    const expected = {
      categoryId: 3,
      tagId: 4,
      keyword: '草稿',
      sortBy: 'view_num',
      sortOrder: 'desc',
    }
    expect(
      fetchBlogPage.mock.calls.slice(1).map(([page, , query]) => [page, query])
    ).toEqual([
      [1, expected],
      [2, expected],
      [1, expected],
    ])
    await act(() => result.current.updateQuery({ tagId: null }))
    expect(result.current).toMatchObject({ ...expected, tagId: null })
    await act(() => result.current.updateQuery({ categoryId: null }))
    expect(result.current).toMatchObject({
      ...expected,
      categoryId: null,
      tagId: null,
    })
  })
})
