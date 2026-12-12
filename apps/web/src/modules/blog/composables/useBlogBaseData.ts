import { useCallback, useEffect, useRef, useState } from 'react'

import { fetchBlogCategories, fetchBlogStats, fetchBlogTags } from '../api'
function cachedResource<T>(fetchValue: () => Promise<T>, lifetime = 300_000) {
  let value: T | undefined
  let expires = 0
  let pending: Promise<T> | undefined
  return {
    get value() {
      return value
    },
    invalidate() {
      pending = undefined
      value = undefined
      expires = 0
    },
    load() {
      if (value !== undefined && Date.now() < expires)
        return Promise.resolve(value)
      if (pending) return pending
      const request: Promise<T> = fetchValue()
        .then((result) => {
          if (pending === request) {
            value = result
            expires = Date.now() + lifetime
          }
          return result
        })
        .finally(() => {
          if (pending === request) pending = undefined
        })
      pending = request
      return request
    },
  }
}

const categories = cachedResource(() => fetchBlogCategories())
const tags = cachedResource(() => fetchBlogTags())
const statistics = cachedResource(() => fetchBlogStats(), 30_000)
const refreshers = new Set<(metadata: boolean) => void>()

export function invalidateBlogStats(metadata = false) {
  statistics.invalidate()
  if (metadata) {
    categories.invalidate()
    tags.invalidate()
  }
  for (const refresh of refreshers) refresh(metadata)
}

export function useBlogBaseData(includeStats = true) {
  const [categoryList, setCategoryList] = useState(categories.value ?? [])
  const [tagList, setTagList] = useState(tags.value ?? [])
  const [stats, setStats] = useState(statistics.value)
  const [statsFailed, setStatsFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  const version = useRef(0)

  const loadBlogBaseData = useCallback(async () => {
    const request = ++version.current
    const current = () => request === version.current
    setLoading(true)
    setStatsFailed(false)
    try {
      const results = await Promise.allSettled([
        categories.load().then((list) => current() && setCategoryList(list)),
        tags.load().then((list) => current() && setTagList(list)),
        includeStats &&
          statistics
            .load()
            .then((result) => current() && setStats(result))
            .catch((reason) => {
              if (current()) setStatsFailed(true)
              throw reason
            }),
      ])
      for (const result of results) {
        if (current() && result.status === 'rejected') throw result.reason
      }
    } finally {
      if (current()) setLoading(false)
    }
  }, [includeStats])

  useEffect(() => {
    const refresh = (metadata: boolean) => {
      if (metadata || includeStats)
        void loadBlogBaseData().catch(() => undefined)
    }
    refreshers.add(refresh)
    return () => {
      refreshers.delete(refresh)
      version.current++
    }
  }, [includeStats, loadBlogBaseData])

  return {
    tagList,
    categoryList,
    stats,
    statsFailed,
    loading,
    loaded: Boolean(
      categories.value && tags.value && (!includeStats || statistics.value)
    ),
    loadBlogBaseData,
  }
}
