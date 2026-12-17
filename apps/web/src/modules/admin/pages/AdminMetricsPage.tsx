import type { ReactNode } from 'react'

import { SwButton as Button } from '@sun-world/ui/sw-button'

import {
  useAdminMetrics,
  type AdminMetricCard,
  type MetricSource,
} from '../composables/useAdminMetrics'
import { useManageCopy } from '../manageCopy'
import { MetricStatus } from '../ui/MetricStatus'
import { ThresholdReadings } from '../ui/ThresholdReadings'
import './admin.css'

export function AdminMetricsPage() {
  const copy = useManageCopy()
  const data = useAdminMetrics()
  return (
    <main className="admin-page">
      <header className="admin-heading">
        <div>
          <p className="eyebrow">{copy.metrics.eyebrow}</p>
          <h1>{copy.metrics.title}</h1>
          <p>{copy.metrics.description}</p>
        </div>

        <Button loading={data.loading} onClick={() => void data.refresh()}>
          {copy.metrics.refresh}
        </Button>
      </header>
      <section
        className="metric-grid"
        aria-label={copy.metrics.metricsOverview}
      >
        {data.summaries.map(({ source, label, value, tone, caption }) => (
          <article
            key={label}
            className={`metric-card tone-${value === undefined ? 'default' : tone}`}
            aria-label={label}
          >
            <span>{label}</span>
            {value !== undefined ? (
              <>
                <strong>{data.formatNumber(value)}</strong>
                <small>{caption}</small>
              </>
            ) : null}
            <MetricStatus label={label} source={source} />
          </article>
        ))}
      </section>
      {data.alerts.snapshot ? (
        <section className="admin-panel">
          <h2>{copy.metrics.activeAlerts}</h2>
          <ThresholdReadings
            source={data.alerts}
            snapshot={data.alerts.snapshot}
          />
        </section>
      ) : null}
      <MetricsGroup
        title={copy.metrics.requestsTitle}
        source={data.requests}
        cards={data.metricCards}
      >
        <section className="admin-grid admin-grid--wide">
          <Panel
            title={copy.metrics.statusCodes}
            empty={copy.metrics.noStatusData}
          >
            {data.statuses.map((status) => (
              <div className="admin-row" key={status.status}>
                <strong>{status.status}</strong>
                <span>
                  {data.formatNumber(status.count)} {copy.metrics.requests}
                </span>
              </div>
            ))}
          </Panel>
          <Panel
            title={copy.metrics.routeLatency}
            empty={copy.metrics.noRouteMetrics}
          >
            {data.routes.map((route) => (
              <div
                className="admin-row admin-row--route"
                key={`${route.method}:${route.route}`}
              >
                <strong>
                  {route.method} {route.route}
                </strong>
                <span>
                  {data.formatNumber(route.count)} {copy.metrics.requests} ·{' '}
                  {data.formatNumber(route.avg_duration_ms)}ms{' '}
                  {copy.metrics.average} ·{' '}
                  {data.formatNumber(route.p95_duration_ms)}ms p95 ·{' '}
                  {route.error_count} {copy.metrics.errors}
                </span>
              </div>
            ))}
          </Panel>
        </section>
      </MetricsGroup>
      <MetricsGroup
        title={copy.metrics.browserTelemetry}
        source={data.telemetry}
        cards={data.telemetryCards}
      >
        <section className="admin-grid admin-grid--wide">
          <Panel
            title={copy.metrics.webVitals}
            empty={copy.metrics.noBrowserPerformance}
          >
            {data.webVitals.map((item) => (
              <div className="admin-row" key={item.metric}>
                <strong>{item.metric}</strong>
                <span>
                  {data.formatNumber(item.count)} {copy.metrics.samples} · p95{' '}
                  {data.formatNumber(item.p95_value)} · {item.poor_count}{' '}
                  {copy.metrics.poor}
                </span>
              </div>
            ))}
          </Panel>
          <Panel
            title={copy.metrics.recentRum}
            empty={copy.metrics.noRecentEvents}
          >
            {data.recentRumEvents.map((event, index) => (
              <div
                className="admin-row"
                key={`${event.name}:${event.timestamp}:${index}`}
              >
                <strong>{event.name}</strong>
                <span>
                  {event.page || '-'} · {event.severity}
                </span>
              </div>
            ))}
          </Panel>
        </section>
      </MetricsGroup>
    </main>
  )
}

function MetricsGroup({
  title,
  source,
  cards,
  children,
}: {
  title: string
  source: MetricSource
  cards: AdminMetricCard[]
  children: ReactNode
}) {
  return (
    <section className="admin-grid" aria-label={title}>
      <div className="admin-actions">
        <h2>{title}</h2>
        <MetricStatus label={title} source={source} />
      </div>
      {source.lastLoadedAt ? (
        <>
          <div className="metric-grid">
            {cards.map((card) => (
              <article
                className={`metric-card tone-${card.tone}`}
                key={card.key}
              >
                <span>{card.label}</span>
                <strong>{card.value}</strong>
                <small>{card.caption}</small>
              </article>
            ))}
          </div>
          {children}
        </>
      ) : null}
    </section>
  )
}

function Panel({
  title,
  empty,
  children,
}: {
  title: string
  empty: string
  children?: ReactNode
}) {
  const hasChildren = Array.isArray(children)
    ? children.length > 0
    : Boolean(children)
  return (
    <section className="admin-panel">
      <h2>{title}</h2>
      {hasChildren ? children : <p className="admin-empty">{empty}</p>}
    </section>
  )
}

export default AdminMetricsPage
