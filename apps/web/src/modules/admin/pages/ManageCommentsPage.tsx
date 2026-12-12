import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'

import type { components } from '@sun-world/contracts'
import { LoadingSkeleton } from '@sun-world/ui/loading-skeleton'
import { SwButton } from '@sun-world/ui/sw-button'
import { SwSelect } from '@sun-world/ui/sw-select'

import { fetchAdminComments, reviewAdminComment } from '../product-api'
import { useManageCopy, useManageLocale } from '../manageCopy'
import { commentCopy } from './commentCopy'
import './manage-comments.css'

type Comment = components['schemas']['AdminComment']
type Status = Comment['status']
type Decision = Exclude<Status, 'pending'>
type Queue = {
  key: string
  state: 'loading' | 'ready' | 'error'
  data?: components['schemas']['AdminCommentPage']
}
type Feedback = {
  id: number
  kind: Decision | 'conflict' | 'removed' | 'unavailable' | 'failure'
}
const statuses = ['pending', 'approved', 'rejected'] as const
const pageSizes = [10, 20, 50]

export default function ManageCommentsPage() {
  const [params, setParams] = useSearchParams()
  const filter =
    statuses.find((value) => value === params.get('status')) ?? 'pending'
  const size = pageSizes.find((n) => String(n) === params.get('pageSize')) ?? 10
  const requested = Number(params.get('page'))
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1
  const key = [filter, page, size].join(':')
  const locale = useManageLocale()
  const text = commentCopy[locale]
  const { comments: copy, table } = useManageCopy()
  const [result, setResult] = useState<Queue>()
  const [pending, setPending] = useState<{ id: number; decision: Decision }>()
  const [feedback, setFeedback] = useState<Feedback>()
  const keepNotice = useRef(false)
  const reading = useRef<AbortController | null>(null)
  const writing = useRef<AbortSignal | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const focus = useRef(false)
  const queue = result?.key === key ? result : null
  const data = queue?.data
  const loading = !queue || queue.state === 'loading'
  const failed = queue?.state === 'error'
  const success = feedback?.kind === 'approved' || feedback?.kind === 'rejected'
  const blocked =
    loading ||
    failed ||
    !!pending ||
    (!!feedback && !success && feedback.kind !== 'unavailable')
  const pages = data ? Math.ceil(data.total / size) : 0

  const navigatePage = useCallback(
    (target: number, nextSize = size, nextFilter = filter) => {
      const next = new URLSearchParams(params)
      next.set('status', nextFilter)
      next.set('page', String(target))
      next.set('pageSize', String(nextSize))
      setParams(next, { replace: true })
    },
    [params, setParams, size, filter]
  )

  const load = useCallback(
    async (discard = false) => {
      reading.current?.abort()
      const controller = new AbortController()
      reading.current = controller
      setResult((previous) => ({
        key,
        state: 'loading',
        data: !discard && previous?.key === key ? previous.data : undefined,
      }))
      try {
        const next = await fetchAdminComments(
          page,
          size,
          filter,
          controller.signal
        )
        if (controller.signal.aborted) return
        const last = Math.max(1, Math.ceil(next.total / size))
        if (page > last) {
          keepNotice.current = true
          return navigatePage(last)
        }
        setResult({ key, state: 'ready', data: next })
      } catch {
        if (!controller.signal.aborted)
          setResult((previous) => ({
            key,
            state: 'error',
            data: previous?.key === key ? previous.data : undefined,
          }))
      }
    },
    [filter, page, size, key, navigatePage]
  )

  useEffect(() => {
    if (
      (params.has('status') && params.get('status') !== filter) ||
      (params.has('pageSize') && params.get('pageSize') !== String(size)) ||
      (params.has('page') && params.get('page') !== String(page))
    ) {
      navigatePage(page)
      return
    }
    setPending(undefined)
    if (!keepNotice.current) setFeedback(undefined)
    keepNotice.current = false
    void load()
    return () => {
      reading.current?.abort()
      writing.current = null
    }
  }, [load, params, filter, size, page, navigatePage])

  useEffect(() => {
    if (focus.current && !loading) {
      focus.current = false
      heading.current?.focus({ preventScroll: true })
      heading.current?.scrollIntoView?.({ block: 'start' })
    }
  }, [loading, feedback])

  function go(target: number, nextSize = size, nextFilter = filter) {
    if (writing.current) return
    focus.current = true
    setFeedback(undefined)
    if (target === page && nextSize === size && nextFilter === filter)
      void load()
    else navigatePage(target, nextSize, nextFilter)
  }

  async function review(row: Comment, decision: Decision) {
    const signal = reading.current?.signal
    if (blocked || writing.current || !signal || signal.aborted) return
    writing.current = signal
    setPending({ id: row.id, decision })
    setFeedback(undefined)
    try {
      await reviewAdminComment(row.id, decision, row.review_version)
      if (signal.aborted) return
      focus.current = true
      setFeedback({ id: row.id, kind: decision })
      if (data?.items.length === 1 && page > 1) {
        keepNotice.current = true
        setResult(undefined)
        navigatePage(page - 1)
      } else {
        void load(true)
      }
    } catch (error) {
      if (signal.aborted) return
      const status =
        error && typeof error === 'object' && 'status' in error
          ? error.status
          : undefined
      focus.current = true
      if (status === 422 && data && queue) {
        setResult({
          ...queue,
          data: {
            ...data,
            items: data.items.map((item) =>
              item.blog_id === row.blog_id
                ? { ...item, article_available: false }
                : item
            ),
          },
        })
      }
      setFeedback({
        id: row.id,
        kind:
          status === 409
            ? 'conflict'
            : status === 404
              ? 'removed'
              : status === 422
                ? 'unavailable'
                : 'failure',
      })
    } finally {
      if (writing.current === signal) {
        writing.current = null
        setPending(undefined)
      }
    }
  }

  return (
    <main className="comment-review">
      <header>
        <h1>{copy.title}</h1>
        <p>{text.intro}</p>
      </header>
      <div className="comment-toolbar">
        <SwSelect
          label={copy.status}
          hideVisibleLabel
          value={filter}
          disabled={!!pending}
          options={statuses.map((value) => ({
            value,
            label: copy.states[value],
          }))}
          onValueChange={(value) => go(1, size, value as Status)}
        />
        <SwButton
          variant="outline"
          disabled={!!pending}
          loading={loading}
          onClick={() => go(page)}
        >
          {failed ? table.retry : copy.refresh}
        </SwButton>
      </div>
      <h2 ref={heading} tabIndex={-1}>
        {copy.states[filter]} {data && <span>{text.count(data.total)}</span>}
      </h2>
      {feedback && (
        <p className="comment-notice" role={success ? 'status' : 'alert'}>
          {feedback.kind === 'failure' ? copy.failure : text[feedback.kind]} #
          {feedback.id}
        </p>
      )}
      {failed && (
        <p className="comment-notice" role="alert">
          {data ? text.stale : text.readError}
        </p>
      )}
      {loading &&
        (data ? (
          <p role="status">{table.loading}</p>
        ) : (
          <LoadingSkeleton label={table.loading} />
        ))}
      {data && (
        <>
          {!data.items.length && <p className="comment-empty">{text.empty}</p>}
          {data.items.map((row) => {
            const available = !row.archived && row.article_available
            const valid =
              Number.isSafeInteger(row.review_version) &&
              row.review_version >= 0
            const title = row.article_title || copy.article + ' ' + row.blog_id
            return (
              <article key={row.id} aria-labelledby={'comment-' + row.id}>
                <header>
                  <h3 id={'comment-' + row.id}>
                    <bdi>{row.author_name}</bdi>
                    <span>#{row.id}</span>
                  </h3>
                  <time dateTime={row.created_at}>
                    {new Date(row.created_at).toLocaleString(
                      locale === 'zh' ? 'zh-CN' : 'en-US'
                    )}
                  </time>
                  <span className="comment-state" data-status={row.status}>
                    {copy.states[row.status]}
                  </span>
                </header>
                <CommentBody
                  content={row.content}
                  more={text.more}
                  less={text.less}
                />
                <footer>
                  <div>
                    <span>
                      {copy.article} {row.blog_id}
                    </span>
                    {available ? (
                      <Link to={'/blog/' + row.blog_id}>{title}</Link>
                    ) : (
                      <span>
                        {title} · {row.archived ? text.archived : text.missing}
                      </span>
                    )}
                  </div>
                  {!valid ? (
                    <span>{text.versionMissing}</span>
                  ) : (
                    <div
                      className="comment-actions"
                      role="group"
                      aria-label={copy.actions}
                    >
                      {(['rejected', 'approved'] as const).map((decision) => {
                        if (
                          decision === row.status ||
                          (decision === 'approved' && !available)
                        )
                          return null
                        return (
                          <SwButton
                            key={decision}
                            disabled={blocked}
                            variant={
                              decision === 'approved' ? 'default' : 'outline'
                            }
                            loading={
                              pending?.id === row.id &&
                              pending.decision === decision
                            }
                            onClick={() => void review(row, decision)}
                          >
                            {decision === 'approved'
                              ? copy.approve
                              : copy.reject}
                          </SwButton>
                        )
                      })}
                    </div>
                  )}
                </footer>
              </article>
            )
          })}
          {(pages > 1 || size !== 10) && (
            <nav aria-label={table.pageNavigation}>
              <SwSelect
                label={table.pageSizeLabel}
                hideVisibleLabel
                value={String(size)}
                disabled={!!pending}
                options={pageSizes.map((n) => ({
                  value: String(n),
                  label: table.pageSizeOption(n),
                }))}
                onValueChange={(value) => go(1, Number(value))}
              />
              <div>
                <SwButton
                  variant="outline"
                  disabled={blocked || page <= 1}
                  onClick={() => go(page - 1)}
                >
                  {text.previous}
                </SwButton>
                <span>
                  {page} / {Math.max(1, pages)}
                </span>
                <SwButton
                  variant="outline"
                  disabled={blocked || page >= pages}
                  onClick={() => go(page + 1)}
                >
                  {text.next}
                </SwButton>
              </div>
            </nav>
          )}
        </>
      )}
    </main>
  )
}

function CommentBody({
  content,
  more,
  less,
}: {
  content: string
  more: string
  less: string
}) {
  const [expanded, setExpanded] = useState(false)
  const short = Array.from(content)
    .slice(0, 220)
    .join('')
    .split('\n')
    .slice(0, 6)
    .join('\n')
  return (
    <div className="comment-body">
      <p dir="auto">
        {expanded ? content : short}
        {!expanded && short !== content && '…'}
      </p>
      {short !== content && (
        <SwButton
          size="sm"
          variant="ghost"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? less : more}
        </SwButton>
      )}
    </div>
  )
}
