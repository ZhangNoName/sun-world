import { SwButton } from '@sun-world/ui/sw-button'
import { LoadingSkeleton } from '@sun-world/ui/loading-skeleton'

import {
  formatDateTime,
  type MetricSource,
} from '../composables/useAdminMetrics'
import { useManageCopy, useManageLocale } from '../manageCopy'

export function MetricStatus({
  label,
  source,
  showTimestamp = true,
}: {
  label: string
  source: MetricSource
  showTimestamp?: boolean
}) {
  const copy = useManageCopy()
  const locale = useManageLocale()
  const { status, lastLoadedAt, requestId } = source
  return (
    <>
      {lastLoadedAt && showTimestamp ? (
        <small>
          <time dateTime={lastLoadedAt.toISOString()}>
            {copy.metrics.updated(formatDateTime(lastLoadedAt, locale))}
          </time>
        </small>
      ) : null}
      {status === 'loading' && !lastLoadedAt ? (
        <LoadingSkeleton
          label={copy.table.loading}
          className="w-full"
          lines={2}
        />
      ) : null}
      {status === 'loading' && lastLoadedAt ? (
        <small role="status">{copy.table.loading}</small>
      ) : null}
      {status === 'error' ? (
        <div className="admin-error-state">
          <p role="alert" className="admin-error">
            {copy.metrics.unavailable(label, Boolean(lastLoadedAt))}
            {requestId ? ` ${copy.logs.requestId} ${requestId}` : ''}
          </p>
          <SwButton
            size="sm"
            variant="outline"
            aria-label={copy.metrics.retry(label)}
            onClick={() => void source.refresh()}
          >
            {copy.overview.retry}
          </SwButton>
        </div>
      ) : null}
    </>
  )
}
