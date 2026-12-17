import { formatNumber } from '../composables/useAdminMetrics'
import type { AdminMetricAlert } from '../types'

export function alertLabel(
  alert: Pick<AdminMetricAlert, 'label' | 'key'>,
  zh: boolean
) {
  if (!zh) return alert.label
  if (alert.key === 'request_error_rate') return '请求错误率'
  if (alert.key === 'request_p95_latency_ms') return '请求耗时 p95'
  const metric = alert.key.match(/^web_vital_(.+)_poor_rate$/)?.[1]
  return metric ? metric.toUpperCase() + ' 表现较差占比' : alert.label
}
export function quantity(value: number, unit: string) {
  return unit === 'ratio'
    ? formatNumber(value * 100) + '%'
    : formatNumber(value) + ' ' + unit
}
