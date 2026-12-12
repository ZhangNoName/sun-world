import { lazy, Suspense, useMemo } from 'react'
import type { EChartsOption } from 'echarts'

import { SwButton as Button } from '@sun-world/ui/sw-button'

import { useTheme } from '@/shared/design/theme'
import {
  formatNumber,
  useAdminRequestMetrics,
} from '../composables/useAdminMetrics'
import { useManageCopy } from '../manageCopy'
import { AiOverviewPanel } from '../ui/AiOutcomePanel'
import { ChartsCard } from '../ui/ChartsCard'
import { MetricStatus } from '../ui/MetricStatus'
import { LoadingSkeleton } from '@sun-world/ui/loading-skeleton'
import './admin.css'

const OverviewContent = lazy(() => import('../ui/OverviewContent'))

export function AdminChartsPage() {
  const copy = useManageCopy()
  const { resolvedMode } = useTheme()
  const data = useAdminRequestMetrics()
  const options = useMemo<EChartsOption>(
    () => ({
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        confine: true,
        valueFormatter: (value) => value + ' ms',
      },
      grid: { top: 36, left: 16, right: 16, bottom: 16, containLabel: true },
      xAxis: {
        type: 'category',
        axisLabel: {
          hideOverlap: true,
          formatter: (_, index) => String(index + 1),
        },
        data: data.routes.map((route) => `${route.method} ${route.route}`),
      },
      yAxis: { type: 'value', name: 'ms' },
      series: [
        {
          name: copy.overview.averageDuration,
          type: 'bar',
          barMaxWidth: 56,
          data: data.routes.map((route) => route.avg_duration_ms),
        },
      ],
    }),
    [copy.overview.averageDuration, data.routes]
  )

  return (
    <main className="admin-page">
      <header className="admin-heading">
        <div>
          <p className="eyebrow">{copy.overview.eyebrow}</p>
          <h1>{copy.overview.title}</h1>
        </div>
      </header>
      <Suspense
        fallback={
          <LoadingSkeleton
            label={copy.table.loading}
            lines={6}
            className="overview-placeholder"
          />
        }
      >
        <OverviewContent />
      </Suspense>
      <AiOverviewPanel />
      <div className="ai-panel-header">
        <div>
          <h2>{copy.metrics.requestsTitle}</h2>
          <p>{copy.overview.description}</p>
        </div>
        {data.status !== 'error' ? (
          <Button
            loading={data.status === 'loading'}
            onClick={() => void data.refresh()}
          >
            {copy.metrics.refresh}
          </Button>
        ) : null}
      </div>
      <MetricStatus label={copy.metrics.requestsTitle} source={data} />
      {data.snapshot &&
        (data.routes.length ? (
          <>
            <ChartsCard
              label={copy.overview.description}
              options={options}
              dark={resolvedMode === 'dark'}
            />
            <section className="admin-panel">
              <h2>{copy.metrics.routeLatency}</h2>
              {data.routes.map((route, index) => (
                <div
                  className="admin-row admin-row--route"
                  key={`${route.method}:${route.route}`}
                >
                  <strong>
                    {index + 1}. {route.method} {route.route}
                  </strong>
                  <span>
                    {copy.overview.averageDuration}{' '}
                    {formatNumber(route.avg_duration_ms)} ms
                  </span>
                </div>
              ))}
            </section>
          </>
        ) : (
          <p className="admin-empty">{copy.overview.empty}</p>
        ))}
    </main>
  )
}

export default AdminChartsPage
