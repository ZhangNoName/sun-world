import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { fetchBlogHistory, fetchBlogRevision, saveDraft } from '../api'
import type {
  BlogCategoryList,
  BlogHistoryItem,
  BlogHistoryDetail,
  BlogTagList,
} from '../types'

type Props = {
  blogId: number
  categories: BlogCategoryList
  tags: BlogTagList
  disabled: boolean
}

export default function ArticleHistory(props: Props) {
  const [items, setItems] = useState<BlogHistoryItem[]>([])
  const [before, setBefore] = useState<number>()
  const [more, setMore] = useState(true)
  const [revision, setRevision] = useState<number>()
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState<'loading' | 'error' | 'done'>('loading')
  useEffect(() => {
    let active = true
    setStatus('loading')
    void fetchBlogHistory(props.blogId, before)
      .then((rows) => {
        if (!active) return
        setItems((prev) => (before === undefined ? rows : [...prev, ...rows]))
        setMore(rows.length === 20 && rows[rows.length - 1].revision > 0)
        setStatus('done')
      })
      .catch(() => {
        if (active) setStatus('error')
      })
    return () => {
      active = false
    }
  }, [props.blogId, before, attempt])

  if (revision !== undefined)
    return (
      <Revision
        {...props}
        revision={revision}
        back={() => setRevision(undefined)}
      />
    )
  return (
    <>
      <p>仅列出被替换的公开版本。恢复会另存一份私人草稿。</p>
      <div className="article-drafts">
        {items.map((item) => (
          <Button
            key={item.revision}
            variant="ghost"
            className="article-revision"
            onClick={() => setRevision(item.revision)}
          >
            <strong>{item.title}</strong>
            <span>
              第 {item.revision + 1} 版 · {item.author || '未署名'} ·{' '}
              {item.updated_at.replace('T', ' ').slice(0, 16)}
            </span>
          </Button>
        ))}
      </div>
      {status === 'loading' ? (
        <p role="status">正在读取历史版本…</p>
      ) : status === 'error' ? (
        <p role="alert">
          读取历史版本失败。
          <Button variant="ghost" onClick={() => setAttempt((n) => n + 1)}>
            重试
          </Button>
        </p>
      ) : !items.length ? (
        <p>暂无历史版本。</p>
      ) : more ? (
        <Button
          variant="outline"
          onClick={() => setBefore(items[items.length - 1].revision)}
        >
          更早的版本
        </Button>
      ) : null}
    </>
  )
}

function Revision({
  blogId,
  revision,
  back,
  categories,
  tags,
  disabled,
}: Props & { revision: number; back: () => void }) {
  const [detail, setDetail] = useState<BlogHistoryDetail>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const draftId = useRef<string | undefined>(undefined)
  const active = useRef(false)
  const navigate = useNavigate()
  useEffect(() => {
    active.current = true
    let cancelled = false
    setError('')
    void fetchBlogRevision(blogId, revision)
      .then((data) => {
        if (!cancelled) setDetail(data)
      })
      .catch(() => {
        if (!cancelled) setError('无法读取此版本的正文。')
      })
    return () => {
      cancelled = true
      active.current = false
    }
  }, [blogId, revision, attempt])

  async function restore() {
    if (!detail || disabled || saving) return
    setSaving(true)
    setError('')
    try {
      const result = await saveDraft(
        (draftId.current ??= crypto.randomUUID()),
        {
          blog_id: blogId,
          base_revision: detail.current_revision,
          expected_revision: 0,
          document: detail.document,
        }
      )
      if (active.current) await navigate('/write?draft=' + result.draft_id)
    } catch {
      if (active.current)
        setError('未能确认草稿保存结果。请重试或查看我的草稿。')
    } finally {
      if (active.current) setSaving(false)
    }
  }
  const doc = detail?.document
  return (
    <>
      {doc ? (
        <section className="article-comparison">
          <h3>
            第 {revision + 1} 版 · {doc.title}
          </h3>
          <p>
            {doc.author || '未署名'} ·{' '}
            {categories.find((c) => c.id === doc.category)?.name ?? '未分类'}
          </p>
          <p>
            标签{' '}
            {doc.tag
              .map((id) => tags.find((t) => t.id === id)?.name ?? '#' + id)
              .join('、') || '无'}
          </p>
          {doc.abstract && doc.abstract !== doc.content && (
            <p>摘要　{doc.abstract}</p>
          )}
          <pre>{doc.content}</pre>
        </section>
      ) : !error ? (
        <p role="status">正在读取正文…</p>
      ) : null}
      {error && <p role="alert">{error}</p>}
      {detail && (
        <p>
          当前公开的是第 {detail.current_revision + 1}{' '}
          版。另存后，原草稿和公开文章都会保留。
        </p>
      )}
      {disabled && <p role="status">请先保存当前修改或解决版本冲突。</p>}
      <div className="func-bar">
        <Button disabled={saving} variant="outline" onClick={back}>
          返回列表
        </Button>
        {detail ? (
          <Button
            disabled={disabled || saving}
            loading={saving}
            onClick={restore}
          >
            恢复为新草稿
          </Button>
        ) : error ? (
          <Button onClick={() => setAttempt((n) => n + 1)}>重试</Button>
        ) : null}
      </div>
    </>
  )
}
