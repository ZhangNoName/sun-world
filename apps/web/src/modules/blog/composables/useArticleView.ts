import { useEffect } from 'react'

import { recordBlogView } from '../api'
import { invalidateBlogStats } from './useBlogBaseData'

const recent = new Map<number, number>()
const windowMs = 30 * 60_000

function lastVisit(id: number) {
  try {
    return Number(sessionStorage.getItem(`blog-view-${id}`)) || 0
  } catch {
    return 0
  }
}

// Only a foreground reading session counts. Ignore brief navigations and editor previews.
export function useArticleView(id: number) {
  useEffect(() => {
    if (!id) return
    let timer: number | undefined
    const schedule = () => {
      window.clearTimeout(timer)
      if (document.hidden) return
      timer = window.setTimeout(async () => {
        const now = Date.now()
        if (now - Math.max(recent.get(id) ?? 0, lastVisit(id)) < windowMs)
          return
        recent.set(id, now)
        try {
          await recordBlogView(id)
        } catch {
          recent.delete(id)
          return
        }
        invalidateBlogStats()
        try {
          sessionStorage.setItem(`blog-view-${id}`, String(now))
        } catch {
          // The in-memory timestamp still prevents repeated counts.
        }
      }, 2000)
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [id])
}
