import { formatNumber } from '../composables/useAdminMetrics'
import { useManageCopy, useManageLocale } from '../manageCopy'
import type { AdminAlertsSnapshot, AdminMetricAlert } from '../types'

function label(alert: AdminMetricAlert, zh: boolean) {
  if (!zh) return alert.label
  if (alert.key === 'request_error_rate') return '请求错误率'
  if (alert.key === 'request_p95_latency_ms') return '请求耗时 p95'
  const metric = alert.key.match(/^web_vital_(.+)_poor_rate$/)?.[1]
  return metric ? metric.toUpperCase() + ' 表现较差占比' : alert.label
}
function quantity(value: number, unit: string) {
  return unit === 'ratio'
    ? formatNumber(value * 100) + '%'
    : formatNumber(value) + ' ' + unit
}
export function ThresholdReadings({
  snapshot,
}: {
  snapshot: AdminAlertsSnapshot
}) {
  const copy = useManageCopy().metrics
  const zh = useManageLocale() === 'zh'
  const requests = snapshot.request_samples
  const vitals = snapshot.vital_samples
  const alerts = [...(snapshot.alerts ?? [])].sort(
    (a, b) =>
      Number(b.severity === 'critical') - Number(a.severity === 'critical')
  )
  const missing = !requests && !vitals && !alerts.length
  return (
    <div className="threshold-readings">
      {missing ? (
        <p>
          {zh ? '暂无请求或网页性能样本。' : 'No request or Web Vital samples.'}
        </p>
      ) : (
        <>
          <p>
            {zh
              ? `请求 ${formatNumber(requests)} 次 · 网页性能样本 ${formatNumber(vitals)} 个`
              : `${formatNumber(requests)} requests · ${formatNumber(vitals)} Web Vital samples`}
          </p>
          {alerts.length ? (
            <ul>
              {alerts.map((alert) => (
                <li key={alert.key}>
                  <strong>
                    <span className={'threshold-' + alert.severity}>
                      {alert.severity === 'critical'
                        ? zh
                          ? '严重'
                          : 'Critical'
                        : zh
                          ? '警告'
                          : 'Warning'}
                    </span>{' '}
                    {label(alert, zh)}
                  </strong>
                  <span>
                    {quantity(alert.actual, alert.unit)} / {copy.threshold}{' '}
                    {quantity(alert.threshold, alert.unit)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p>{copy.noActiveAlerts}</p>
          )}
        </>
      )}
      <small>
        {zh
          ? '仅统计本进程。错误率自启动累计，p95 取最近 200 次请求。'
          : 'This process only. Error rate since start, p95 over its last 200 requests.'}
      </small>
    </div>
  )
}
