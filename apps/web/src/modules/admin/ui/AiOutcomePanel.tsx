import { Link } from 'react-router'
import { SwButton } from '@sun-world/ui/sw-button'

import {
  formatDateTime,
  formatNumber,
  useMetricSource,
  type MetricSource,
} from '../composables/useAdminMetrics'
import { useManageCopy, useManageLocale } from '../manageCopy'
import { fetchAiRunOutcomes, type AiRunOutcomes } from '../product-api'
import { MetricStatus } from './MetricStatus'

const loadSummary = (signal: AbortSignal) =>
  fetchAiRunOutcomes({ limit: 0 }, signal)

export function AiOverviewPanel() {
  const source = useMetricSource(loadSummary)
  return <AiOutcomePanel source={source} compact />
}

export function AiOutcomePanel({
  source,
  compact = false,
}: {
  source: MetricSource<AiRunOutcomes>
  compact?: boolean
}) {
  const copy = useManageCopy().aiOperations
  const locale = useManageLocale()
  const data = source.snapshot
  const total = data && data.completed + data.failed + data.cancelled
  return (
    <section className="admin-panel ai-outcomes" aria-label={copy.outcomes}>
      <header className="ai-panel-header">
        <div>
          <h2>{copy.outcomes}</h2>
          {data && (
            <p>
              {copy.range}{' '}
              <time dateTime={data.started_at}>
                {formatDateTime(data.started_at, locale)}
              </time>
              {' – '}
              <time dateTime={data.ended_at}>
                {formatDateTime(data.ended_at, locale)}
              </time>
            </p>
          )}
        </div>
        <div className="ai-panel-tools">
          {source.status !== 'error' && (
            <SwButton
              size="sm"
              variant="outline"
              loading={source.status === 'loading'}
              onClick={() => void source.refresh()}
            >
              {copy.refreshOutcomes}
            </SwButton>
          )}
          {compact && (
            <Link to="/manage/ai/operations#failures">{copy.details}</Link>
          )}
        </div>
      </header>
      <MetricStatus
        label={copy.outcomes}
        source={source}
        showTimestamp={false}
      />
      {data?.incomplete && (
        <p className="ai-partial" role="status">
          {copy.incomplete}
        </p>
      )}
      {data &&
        (total ? (
          <>
            <dl className="ai-results">
              <div>
                <dt>{copy.total}</dt>
                <dd>{formatNumber(total)}</dd>
              </div>
              {(['completed', 'failed', 'cancelled'] as const).map((key) => (
                <div key={key}>
                  <dt className={'ai-result-' + key}>{copy.fields[key]}</dt>
                  <dd>{formatNumber(data[key])}</dd>
                </div>
              ))}
            </dl>
            {!compact && (
              <section className="ai-usage" aria-label={copy.usage}>
                <dl>
                  <div>
                    <dt>{copy.input}</dt>
                    <dd>
                      {data.input_tokens == null
                        ? copy.unknown
                        : formatNumber(data.input_tokens)}
                    </dd>
                  </div>
                  <div>
                    <dt>{copy.output}</dt>
                    <dd>
                      {data.output_tokens == null
                        ? copy.unknown
                        : formatNumber(data.output_tokens)}
                    </dd>
                  </div>
                  <div>
                    <dt>{copy.unknownUsage}</dt>
                    <dd>
                      {formatNumber(data.unknown_usage)} / {formatNumber(total)}
                    </dd>
                  </div>
                </dl>
                <p>{copy.usageNote}</p>
              </section>
            )}
          </>
        ) : (
          <p className="admin-empty">{copy.empty}</p>
        ))}
    </section>
  )
}
