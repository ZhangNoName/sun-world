import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { SwButton } from '@sun-world/ui/sw-button'

import {
  formatDateTime,
  formatNumber,
  type MetricSource,
} from '../composables/useAdminMetrics'
import { useManageCopy, useManageLocale } from '../manageCopy'
import { fetchAiRunOutcomes, type AiRunOutcomes } from '../product-api'

type Page = Pick<AiRunOutcomes, 'failures' | 'next_cursor'>

interface More extends Page {
  loadedAt: Date
  incomplete: boolean
  state: 'loading' | 'error' | 'ready'
}

function unique(failures: Page['failures']) {
  return [...new Map(failures.map((item) => [item.run_id, item])).values()]
}

export function AiFailures({
  snapshot,
  loadedAt,
  status,
  refresh,
}: {
  snapshot: AiRunOutcomes
  loadedAt: Date
  status: MetricSource['status']
  refresh: MetricSource['refresh']
}) {
  const { aiOperations: copy, logs, table, metrics } = useManageCopy()
  const locale = useManageLocale()
  const section = useRef<HTMLElement>(null)
  const { hash } = useLocation()
  useEffect(() => {
    if (hash !== '#failures') return
    section.current?.focus({ preventScroll: true })
    section.current?.scrollIntoView?.({ block: 'start' })
  }, [hash])

  const pending = useRef<AbortController | null>(null)
  const [more, setMore] = useState<More>()
  useEffect(
    () => () => {
      pending.current?.abort()
      pending.current = null
    },
    [loadedAt, status]
  )

  // Keep pages during a failed refresh. A successful first page owns a new
  // timestamp object even if the server returned the same time range.
  const initial = useMemo(() => unique(snapshot.failures), [snapshot.failures])
  const current = more?.loadedAt === loadedAt ? more : null
  const failures = current?.failures ?? initial
  const cursor = current ? current.next_cursor : snapshot.next_cursor
  async function loadMore() {
    if (!cursor || pending.current || status !== 'ready') return
    const controller = new AbortController()
    pending.current = controller
    const previous = {
      loadedAt,
      failures,
      next_cursor: cursor,
      incomplete: current?.incomplete ?? false,
    }
    setMore({ ...previous, state: 'loading' })
    try {
      const page = await fetchAiRunOutcomes(
        { cursor, limit: 20 },
        controller.signal
      )
      if (controller.signal.aborted) return
      if (
        page.next_cursor === cursor ||
        page.started_at !== snapshot.started_at ||
        page.ended_at !== snapshot.ended_at ||
        page.failed !== snapshot.failed
      ) {
        setMore({ ...previous, state: 'error' })
      } else {
        setMore({
          loadedAt,
          incomplete: previous.incomplete || page.incomplete,
          state: 'ready',
          failures: unique([...failures, ...page.failures]),
          next_cursor: page.next_cursor,
        })
      }
    } catch {
      if (!controller.signal.aborted) setMore({ ...previous, state: 'error' })
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }

  return (
    <section
      id="failures"
      className="admin-panel ai-failures"
      aria-label={copy.failures}
      tabIndex={-1}
      ref={section}
    >
      <header className="ai-panel-header">
        <h2>{copy.failures}</h2>
        {snapshot.failed > 0 && (
          <span role="status">
            {formatNumber(failures.length)} / {formatNumber(snapshot.failed)}
          </span>
        )}
      </header>
      {current?.incomplete && !snapshot.incomplete && (
        <p className="ai-partial" role="status">
          {copy.incomplete}
        </p>
      )}
      {status === 'error' && (
        <p className="ai-partial" role="status">
          {metrics.unavailable(copy.failures, true)}
        </p>
      )}
      {failures.length ? (
        <ul>
          {failures.map(
            ({ run_id, finished_at, code, request_id, duration_ms }) => (
              <li key={run_id}>
                <div>
                  <strong>{copy.reasons[code]}</strong>
                  <code>{code}</code>
                </div>
                <div>
                  <time dateTime={finished_at}>
                    {formatDateTime(finished_at, locale)}
                  </time>
                  <span>
                    {logs.duration} {formatNumber(duration_ms)} ms
                  </span>
                </div>
                {request_id ? (
                  <div>
                    <span>{logs.requestId}</span>
                    <Link
                      to={
                        '/manage/system/logs?' +
                        new URLSearchParams({ request_id })
                      }
                    >
                      {request_id}
                    </Link>
                  </div>
                ) : (
                  <span>{copy.missingId}</span>
                )}
              </li>
            )
          )}
        </ul>
      ) : (
        <p className="admin-empty">
          {snapshot.failed ? copy.noDetails : copy.noFailures}
        </p>
      )}
      {status === 'ready' && cursor && (
        <footer>
          {current?.state === 'error' && (
            <p className="admin-error" role="alert">
              {copy.moreFailed}
            </p>
          )}
          <SwButton
            variant="outline"
            loading={current?.state === 'loading'}
            onClick={() => void loadMore()}
          >
            {current?.state === 'error' ? table.retry : copy.loadMore}
          </SwButton>
          {current?.state === 'error' && (
            <SwButton onClick={() => void refresh()}>
              {metrics.refresh}
            </SwButton>
          )}
        </footer>
      )}
    </section>
  )
}
