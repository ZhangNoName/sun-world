import { useEffect, useRef, useState } from 'react'
import { SwButton } from '@sun-world/ui/sw-button'
import { SunMarkdownPreview } from '@/shared/markdown'
import { previewSource } from '../media-source'
import { fetchDraft } from '../api'
import type { useBlogAuthoring } from '../composables/useBlogAuthoring'
import { invalidateBlogStats } from '../composables/useBlogBaseData'
import type { BlogCategoryList, BlogTagList } from '../types'

export default function ScheduledPreview({
  authoring,
  categories,
  tags,
}: {
  authoring: ReturnType<typeof useBlogAuthoring>
  categories: BlogCategoryList
  tags: BlogTagList
}) {
  const { source, doc, activity, conflict, refreshScheduled } = authoring
  const planned = source.publication
  const refresh = useRef<() => void>(undefined)
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!planned?.scheduled_at || activity !== 'idle' || conflict) return
    const due = Date.parse(planned.next_attempt_at ?? planned.scheduled_at)
    let active = true
    let fetching = false
    let timer: number
    const queue = () => {
      timer = window.setTimeout(
        check,
        Math.min(2147483647, Math.max(15000, due - Date.now() + 1000))
      )
    }
    async function check() {
      if (fetching || !planned) return
      window.clearTimeout(timer)
      if (document.hidden) return queue()
      fetching = true
      setLoading(true)
      try {
        const latest = await fetchDraft(planned.draft_id)
        if (!active) return
        if (latest.published_revision > planned.published_revision)
          invalidateBlogStats(true)
        refreshScheduled(latest)
      } catch {
        if (active) refreshScheduled()
      } finally {
        fetching = false
        if (active) {
          setLoading(false)
          queue()
        }
      }
    }
    setLoading(false)
    queue()
    document.addEventListener('visibilitychange', check)
    refresh.current = check
    return () => {
      active = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
      refresh.current = undefined
    }
  }, [planned, activity, conflict, refreshScheduled])
  const names = doc.tag
    .map((id) => tags.find((tag) => tag.id === id)?.name ?? '#' + id)
    .concat(doc.new_tags ?? [])
  return (
    <article className="article-comparison">
      <div className="func-bar">
        <h2>{doc.title}</h2>
        <SwButton
          variant="ghost"
          disabled={loading || activity !== 'idle' || !!conflict}
          onClick={() => refresh.current?.()}
        >
          {loading ? '正在刷新…' : '刷新发布状态'}
        </SwButton>
      </div>
      <p>
        {[
          doc.author,
          doc.new_category ||
            categories.find((c) => c.id === doc.category)?.name,
          names.join('、'),
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {doc.abstract && <p>{doc.abstract}</p>}
      <SunMarkdownPreview content={doc.content} imageSource={previewSource} />
    </article>
  )
}
