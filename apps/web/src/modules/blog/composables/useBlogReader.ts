import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useReducedMotion } from '@/shared/design'
import { canonicalUrl } from '@/shared/seo'
import { formatDate } from '@/util/function'
import { articleLength } from '../article-length'
import { fetchBlogById } from '../api'
import { getBlogErrorMessage } from '../errors'
import type { BlogDetail, MarkdownHeadingItem } from '../types'

const emptyBlog = {
  author: '',
  abstract: '',
  revision: 0,
  byte_num: 0,
  category: null,
  comment_num: 0,
  content: '',
  created_at: '',
  id: 0,
  tag: [],
  title: '',
  updated_at: '',
  view_num: 0,
} as BlogDetail

export function useBlogReader(id: string) {
  const blogPreview = useRef<HTMLDivElement>(null)
  const requestId = useRef(0)
  const prefersReducedMotion = useReducedMotion()
  const [catalog, setCatalog] = useState<MarkdownHeadingItem[]>([])
  const [activeHeadingId, setActiveHeadingId] = useState('')
  const [result, setResult] = useState<{
    id: string
    article?: BlogDetail
    error?: string
  } | null>(null)
  const current = result?.id === id ? result : null
  const blogInfo = current?.article ?? emptyBlog
  const error = id ? current?.error : '文章链接缺少 ID。'
  const loading = Boolean(id) && current === null
  const articleCanonical = canonicalUrl(
    id ? `/blog/${encodeURIComponent(id)}` : '/blog'
  )
  const articleDescription =
    blogInfo.abstract || blogInfo.title || '浏览 Sun World 的技术博客文章。'

  const loadBlog = useCallback(async () => {
    if (!id) return
    const currentId = ++requestId.current
    setResult(null)
    try {
      const next = await fetchBlogById(id)
      if (currentId === requestId.current) setResult({ id, article: next })
    } catch (error) {
      if (currentId === requestId.current)
        setResult({ id, error: getBlogErrorMessage(error) })
    }
  }, [id])

  useEffect(
    () => () => {
      requestId.current += 1
    },
    [id]
  )

  const scrollToHeading = useCallback(
    (headingId: string) => {
      const target = blogPreview.current?.querySelector<HTMLElement>(
        `#${CSS.escape(headingId)}`
      )
      const root = document.querySelector<HTMLElement>('.app-container')
      if (!target || !root) return
      root.scrollTo({
        top:
          root.scrollTop +
          target.getBoundingClientRect().top -
          root.getBoundingClientRect().top -
          88,
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
      })
      window.history.replaceState(
        window.history.state,
        '',
        `#${encodeURIComponent(headingId)}`
      )
      setActiveHeadingId(headingId)
    },
    [prefersReducedMotion]
  )

  useEffect(() => {
    if (!catalog.length) return
    const followHash = () => {
      try {
        const headingId = decodeURIComponent(window.location.hash.slice(1))
        if (headingId) scrollToHeading(headingId)
      } catch {
        // Ignore malformed URL fragments without interrupting article rendering.
      }
    }
    followHash()
    window.addEventListener('hashchange', followHash)
    return () => window.removeEventListener('hashchange', followHash)
  }, [catalog, scrollToHeading])

  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.app-container')
    if (!root || !catalog.length) return
    let frameId: number | null = null
    const update = () => {
      frameId = null
      const headings = Array.from(
        blogPreview.current?.querySelectorAll<HTMLElement>(
          'h1,h2,h3,h4,h5,h6'
        ) ?? []
      )
      const maxScrollTop = root.scrollHeight - root.clientHeight
      const atEnd = maxScrollTop > 0 && root.scrollTop >= maxScrollTop - 1
      const activeHeading = atEnd
        ? headings.at(-1)
        : headings
            .filter((heading) => heading.getBoundingClientRect().top <= 96)
            .at(-1)
      const nextHeadingId = activeHeading?.id ?? headings[0]?.id ?? ''
      setActiveHeadingId((current) =>
        current === nextHeadingId ? current : nextHeadingId
      )
    }
    const scheduleUpdate = () => {
      if (frameId !== null) return
      frameId = window.requestAnimationFrame(update)
    }
    root.addEventListener('scroll', scheduleUpdate, { passive: true })
    scheduleUpdate()
    return () => {
      root.removeEventListener('scroll', scheduleUpdate)
      if (frameId !== null) window.cancelAnimationFrame(frameId)
    }
  }, [catalog])

  return useMemo(
    () => ({
      blogPreview,
      catalog,
      activeHeadingId,
      loading,
      blogInfo,
      error,
      articleCanonical,
      articleDescription,
      publishedAt: blogInfo.created_at ? formatDate(blogInfo.created_at) : '-',
      commentCount: blogInfo.comment_num ?? 0,
      wordCount: blogInfo.byte_num || articleLength(blogInfo.content),
      handlePreviewCatalog: setCatalog,
      scrollToHeading,
      loadBlog,
    }),
    [
      activeHeadingId,
      articleCanonical,
      articleDescription,
      blogInfo,
      error,
      catalog,
      loadBlog,
      loading,
      scrollToHeading,
    ]
  )
}
