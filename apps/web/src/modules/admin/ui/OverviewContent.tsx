import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { SwButton } from '@sun-world/ui/sw-button'

import { fetchAdminAlerts } from '../api'
import {
  formatDateTime,
  formatNumber,
  useMetricSource,
  type MetricSource,
} from '../composables/useAdminMetrics'
import { useManageCopy, useManageLocale } from '../manageCopy'
import { fetchPendingComments, fetchRecentPublications } from '../product-api'
import { MetricStatus } from './MetricStatus'
import { ThresholdReadings } from './ThresholdReadings'
import './overview-content.css'

const labels = {
  zh: {
    pending: '待审核评论',
    oldest: '最早提交',
    review: '进入审核',
    archived: (n: number) => `其中 ${n} 条来自已归档文章，仅可驳回。`,
    clear: '暂无待审核评论。',
    published: '近期发布',
    order: '按首次发布时间排序，显示数据库时间。',
    manage: '管理文章',
    empty: '暂无公开文章。',
    gap: '这批记录没有可读正文，可以继续查看更早的文章。',
    last: '没有更早的公开文章。',
    older: '更早发布',
    newer: '较新发布',
    page: (n: number) => `第 ${n} 页`,
    alerts: '当前进程阈值',
    details: '查看请求指标',
    sampled: '采样于',
    refreshed: '读取于',
    reload: (label: string) => '刷新' + label,
  },
  en: {
    pending: 'Pending comments',
    oldest: 'Oldest submission',
    review: 'Review comments',
    archived: (n: number) => `From archived articles: ${n}. Rejection only.`,
    clear: 'No comments awaiting review.',
    published: 'Recent publications',
    order: 'First publication, in database time.',
    manage: 'Manage articles',
    empty: 'No published articles.',
    gap: 'No readable articles in this batch. You can browse older entries.',
    last: 'No earlier public articles.',
    older: 'Older',
    newer: 'Newer',
    page: (n: number) => `Page ${n}`,
    alerts: 'Current process thresholds',
    details: 'View request metrics',
    sampled: 'Sampled',
    refreshed: 'Loaded',
    reload: (label: string) => 'Refresh ' + label,
  },
}

function OverviewPanel({
  title,
  source,
  children,
  sampledAt,
  focusTitle = false,
}: {
  title: string
  source: MetricSource
  children: ReactNode
  sampledAt?: string
  focusTitle?: boolean
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (!focusTitle) return
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView?.({ block: 'nearest' })
  }, [focusTitle])
  const locale = useManageLocale()
  const text = labels[locale]
  const refresh = useManageCopy().metrics.refresh
  const date = sampledAt ?? source.lastLoadedAt?.toISOString()
  return (
    <section className="admin-panel overview-card" aria-label={title}>
      <header>
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
        {source.status !== 'error' && (
          <SwButton
            size="sm"
            variant="outline"
            loading={source.status === 'loading'}
            aria-label={text.reload(title)}
            onClick={() => void source.refresh()}
          >
            {refresh}
          </SwButton>
        )}
      </header>
      <MetricStatus label={title} source={source} showTimestamp={false} />
      {children}
      {date && (
        <small>
          {sampledAt ? text.sampled : text.refreshed}{' '}
          <time dateTime={date}>{formatDateTime(date, locale)}</time>
        </small>
      )}
    </section>
  )
}

function PendingPanel() {
  const locale = useManageLocale()
  const text = labels[locale]
  const source = useMetricSource(fetchPendingComments)
  const data = source.snapshot
  return (
    <OverviewPanel title={text.pending} source={source}>
      {data &&
        (data.pending_count ? (
          <>
            <div className="overview-tally">
              <strong>{formatNumber(data.pending_count)}</strong>
              {data.oldest_at && (
                <span>
                  {text.oldest}{' '}
                  <time dateTime={data.oldest_at}>
                    {new Date(data.oldest_at).toLocaleString(
                      locale === 'zh' ? 'zh-CN' : 'en-US'
                    )}
                  </time>
                </span>
              )}
            </div>
            {data.archived_count > 0 && (
              <p>{text.archived(data.archived_count)}</p>
            )}
          </>
        ) : (
          <p>{text.clear}</p>
        ))}
      <Link to="/manage/content/comments?status=pending">{text.review}</Link>
    </OverviewPanel>
  )
}

function ThresholdPanel() {
  const text = labels[useManageLocale()]
  const source = useMetricSource(fetchAdminAlerts)
  const data = source.snapshot
  return (
    <OverviewPanel
      title={text.alerts}
      source={source}
      sampledAt={data?.generated_at}
    >
      {data && <ThresholdReadings source={source} snapshot={data} />}
      <Link to="/manage/metrics">{text.details}</Link>
    </OverviewPanel>
  )
}

function Publications({
  cursors,
  paged,
  change,
}: {
  paged: boolean
  cursors: string[]
  change: (next: string[]) => void
}) {
  const text = labels[useManageLocale()]
  const cursor = cursors.at(-1)
  const load = useCallback(
    (signal: AbortSignal) => fetchRecentPublications(signal, cursor),
    [cursor]
  )
  const source = useMetricSource(load)
  const data = source.snapshot
  const next = data?.next_cursor
  return (
    <OverviewPanel title={text.published} source={source} focusTitle={paged}>
      <p>{text.order}</p>
      {data &&
        (data.items.length ? (
          <ol className="publication-list">
            {data.items.map((article) => (
              <li key={article.id}>
                <Link to={`/blog/${article.id}`}>{article.title}</Link>
                <div>
                  <time dateTime={article.created_at}>
                    {article.created_at.slice(0, 16).replace('T', ' ')}
                  </time>
                  {article.author && <span>{article.author}</span>}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p>{next ? text.gap : cursor ? text.last : text.empty}</p>
        ))}
      {(cursor || next) && (
        <nav aria-label={text.published}>
          <SwButton
            size="sm"
            variant="outline"
            disabled={!cursor}
            onClick={() => change(cursors.slice(0, -1))}
          >
            {text.newer}
          </SwButton>
          <span aria-live="polite">{text.page(cursors.length + 1)}</span>
          <SwButton
            size="sm"
            variant="outline"
            disabled={!next || source.status !== 'ready'}
            onClick={() => next && change([...cursors, next])}
          >
            {text.older}
          </SwButton>
        </nav>
      )}
      <Link to="/manage/content/blog">{text.manage}</Link>
    </OverviewPanel>
  )
}

export default function OverviewContent() {
  const [cursors, setCursors] = useState<string[]>([])
  const [paged, setPaged] = useState(false)
  return (
    <div className="overview-content">
      <div className="overview-work">
        <PendingPanel />
        <ThresholdPanel />
      </div>
      <Publications
        key={cursors.at(-1) ?? 'start'}
        cursors={cursors}
        paged={paged}
        change={(next) => {
          setPaged(true)
          setCursors(next)
        }}
      />
    </div>
  )
}
