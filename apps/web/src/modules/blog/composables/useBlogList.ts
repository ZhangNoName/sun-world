import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { formatDate } from '@/util/function'
import { fetchBlogPage } from '../api'
import type {
  BlogListItem,
  BlogListQuery,
  BlogListViewModel,
  BlogRawItem,
  CategoryResponse,
  TagResponse,
} from '../types'

export function useBlogList(
  tagList: TagResponse[],
  categoryList: CategoryResponse[],
  pageSize = 5
): BlogListViewModel {
  const [rows, setRows] = useState<BlogRawItem[]>([])
  const [failedPage, setFailedPage] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [query, setQuery] = useState<Required<BlogListQuery>>({
    keyword: '',
    sortBy: 'updated_at',
    sortOrder: 'desc',
    categoryId: null,
    tagId: null,
  })
  const activeQuery = useRef(query)
  const state = useRef({
    page: 0,
    hasMore: false,
    controller: null as AbortController | null,
  })
  useEffect(() => () => state.current.controller?.abort(), [])

  const mapItem = useCallback(
    (item: BlogRawItem): BlogListItem => {
      const labels = (item.tag ?? [])
        .map((id) => tagList.find((tag) => String(tag.id) === String(id))?.name)
        .filter((name): name is string => Boolean(name))
        .map((name) =>
          /^frontend-basic-\d{2}$/.test(name)
            ? '前端基础'
            : /^algorithm-basic-\d{2}$/.test(name)
              ? '算法基础'
              : name
        )
      return {
        id: String(item.id ?? ''),
        title: item.title,
        abstract: item.abstract,
        publishTime: item.created_at ? formatDate(item.created_at) : '-',
        lastUpdateTime: item.updated_at ? formatDate(item.updated_at) : '-',
        tags: Array.from(new Set(labels)),
        category:
          categoryList.find(
            (category) => String(category.id) === String(item.category)
          )?.name ?? '未分类',
        byteNum: item.byte_num,
        commentNum: item.comment_num,
        viewNum: item.view_num,
      }
    },
    [categoryList, tagList]
  )

  const items = useMemo(() => rows.map(mapItem), [rows, mapItem])

  const requestPage = useCallback(
    async (page: number, nextQuery: BlogListQuery, append: boolean) => {
      if (append && state.current.controller) return
      const controller = new AbortController()
      state.current.controller?.abort()
      state.current.controller = controller
      if (!append) {
        state.current.page = 0
        state.current.hasMore = false
        setHasMore(false)
        setRows([])
        setTotal(0)
      }
      setFailedPage(null)
      setLoading(true)
      try {
        const response = await fetchBlogPage(
          page,
          pageSize,
          nextQuery,
          controller.signal
        )
        if (controller.signal.aborted) return
        const nextRows = response.list ?? []
        // A page can be sparse when metadata has no public body. Advance by
        // the scanned candidate window rather than the number of visible cards.
        const more = page * pageSize < response.total
        state.current.hasMore = more
        setHasMore(more)
        setRows((current) => (append ? [...current, ...nextRows] : nextRows))
        state.current.page = page
        setTotal(response.total)
      } catch (error) {
        if (!controller.signal.aborted) {
          setFailedPage(page)
          throw error
        }
      } finally {
        if (state.current.controller === controller) {
          state.current.controller = null
          if (!controller.signal.aborted) setLoading(false)
        }
      }
    },
    [pageSize]
  )

  const loadFirstPage = useCallback(
    () => requestPage(1, activeQuery.current, false),
    [requestPage]
  )

  const loadMore = useCallback(() => {
    if (!state.current.hasMore || state.current.controller)
      return Promise.resolve()
    return requestPage(state.current.page + 1, activeQuery.current, true)
  }, [requestPage])

  const updateQuery = useCallback(
    (patch: BlogListQuery) => {
      const current = activeQuery.current
      const next = {
        keyword: patch.keyword ?? current.keyword,
        sortBy: patch.sortBy ?? current.sortBy,
        sortOrder: patch.sortOrder ?? current.sortOrder,
        categoryId:
          patch.categoryId === undefined
            ? current.categoryId
            : patch.categoryId,
        tagId: patch.tagId === undefined ? current.tagId : patch.tagId,
      }
      activeQuery.current = next
      setQuery(next)
      return requestPage(1, next, false)
    },
    [requestPage]
  )

  return {
    items,
    failedPage,
    loading,
    total,
    hasMore,
    ...query,
    loadFirstPage,
    loadMore,
    updateQuery,
  }
}
