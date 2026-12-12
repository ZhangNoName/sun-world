import { Link } from 'react-router'
import { SwButton } from '@sun-world/ui/sw-button'

import { formatNumber, useMetricSource } from '../composables/useAdminMetrics'
import { useManageCopy, useManageLocale } from '../manageCopy'
import { fetchAiRunMetrics, fetchAiRunOutcomes } from '../product-api'
import { AiOutcomePanel } from '../ui/AiOutcomePanel'
import { AiFailures } from '../ui/AiFailures'
import { MetricStatus } from '../ui/MetricStatus'
import './admin.css'

const loadOutcomes = (signal: AbortSignal) =>
  fetchAiRunOutcomes({ limit: 20 }, signal)

export default function AiOperationsPage() {
  const copy = useManageCopy().aiOperations
  const outcomes = useMetricSource(loadOutcomes)
  return (
    <main className="admin-page ai-operations">
      <header className="admin-heading">
        <div>
          <h1>{copy.title}</h1>
          <p>{copy.intro}</p>
        </div>
        <Link to="/manage/system/logs">{copy.logs}</Link>
      </header>
      <AiOutcomePanel source={outcomes} />
      <ProcessMetrics />
      {outcomes.snapshot && outcomes.lastLoadedAt && (
        <AiFailures
          snapshot={outcomes.snapshot}
          loadedAt={outcomes.lastLoadedAt}
          status={outcomes.status}
          refresh={outcomes.refresh}
        />
      )}
    </main>
  )
}

function ProcessMetrics() {
  const copy = useManageCopy().aiOperations
  const locale = useManageLocale()
  const source = useMetricSource(fetchAiRunMetrics)
  const { snapshot } = source
  return (
    <section className="admin-panel ai-process" aria-label={copy.process}>
      <header className="ai-panel-header">
        <div>
          <h2>{copy.process}</h2>
          <p>{copy.description}</p>
        </div>
        {source.status !== 'error' && (
          <SwButton
            size="sm"
            variant="outline"
            loading={source.status === 'loading'}
            onClick={() => void source.refresh()}
          >
            {copy.refresh}
          </SwButton>
        )}
      </header>
      <div className="ai-process-time">
        {snapshot && (
          <small>
            {copy.since}{' '}
            <time dateTime={snapshot.started_at}>
              {new Date(snapshot.started_at).toLocaleString(
                locale === 'zh' ? 'zh-CN' : 'en-US'
              )}
            </time>
          </small>
        )}
        <MetricStatus label={copy.process} source={source} />
      </div>
      {snapshot && (
        <dl className="ai-results">
          {(
            ['started', 'active', 'completed', 'failed', 'cancelled'] as const
          ).map((key) => (
            <div key={key}>
              <dt>{copy.fields[key]}</dt>
              <dd>{formatNumber(snapshot[key])}</dd>
            </div>
          ))}
          <div>
            <dt>{copy.latency}</dt>
            <dd>
              {snapshot.sample_count
                ? formatNumber(snapshot.p95_duration_ms) + ' ms'
                : '—'}
            </dd>
            <small>
              {copy.samples} {formatNumber(snapshot.sample_count)}
            </small>
          </div>
        </dl>
      )}
    </section>
  )
}
