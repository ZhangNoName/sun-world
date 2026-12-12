import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  fetchAdminAlerts,
  fetchAdminMetrics,
  fetchAdminMetricsHistory,
  fetchAdminTelemetry,
} from '../api'
import { useManageCopy, useManageLocale } from '../manageCopy'
import type { AdminMetricAlert } from '../types'

export interface AdminMetricCard {
  key: string
  label: string
  value: string
  tone: 'default' | 'success' | 'warning' | 'danger'
  caption: string
}

interface MetricState<T> {
  snapshot: T | null
  status: 'loading' | 'ready' | 'error'
  lastLoadedAt: Date | null
  requestId?: string
}

export interface MetricSource<T = unknown> extends MetricState<T> {
  refresh: () => Promise<void>
}

export function useMetricSource<T>(
  load: (signal: AbortSignal) => Promise<T>
): MetricSource<T> {
  const [state, setState] = useState<MetricState<T>>({
    snapshot: null,
    status: 'loading',
    lastLoadedAt: null,
  })
  const pending = useRef<AbortController | null>(null)
  const refresh = useCallback(async () => {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setState((current) =>
      current.status === 'loading'
        ? current
        : { ...current, status: 'loading', requestId: undefined }
    )
    try {
      const snapshot = await load(controller.signal)
      if (controller.signal.aborted) return
      if (!snapshot) throw new Error('Missing metric snapshot')
      setState({ snapshot, status: 'ready', lastLoadedAt: new Date() })
    } catch (error) {
      if (controller.signal.aborted) return
      const requestId =
        error &&
        typeof error === 'object' &&
        'requestId' in error &&
        typeof error.requestId === 'string'
          ? error.requestId
          : undefined
      setState((current) => ({ ...current, status: 'error', requestId }))
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }, [load])

  useEffect(() => {
    void refresh()
    return () => pending.current?.abort()
  }, [refresh])

  return { ...state, refresh }
}

const loadRequestHistory = (signal: AbortSignal) =>
  fetchAdminMetricsHistory('request', 20, signal)
const loadRumHistory = (signal: AbortSignal) =>
  fetchAdminMetricsHistory('rum', 20, signal)

export function useAdminRequestMetrics() {
  const requests = useMetricSource(fetchAdminMetrics)
  const { snapshot } = requests
  const routes = useMemo(
    () =>
      [...(snapshot?.routes ?? [])].sort(
        (a, b) =>
          b.error_count - a.error_count || b.avg_duration_ms - a.avg_duration_ms
      ),
    [snapshot]
  )
  return { ...requests, routes }
}

export function useAdminMetrics() {
  const copy = useManageCopy()
  const locale = useManageLocale()
  const requests = useAdminRequestMetrics()
  const telemetry = useMetricSource(fetchAdminTelemetry)
  const alerts = useMetricSource(fetchAdminAlerts)
  const requestHistory = useMetricSource(loadRequestHistory)
  const rumHistory = useMetricSource(loadRumHistory)
  const sources = [requests, telemetry, alerts, requestHistory, rumHistory]
  const { snapshot, routes } = requests
  const telemetrySnapshot = telemetry.snapshot
  const alertsSnapshot = alerts.snapshot
  const statuses = useMemo(
    () => [...(snapshot?.statuses ?? [])].sort((a, b) => b.status - a.status),
    [snapshot]
  )
  const webVitals = useMemo(
    () =>
      Object.entries(telemetrySnapshot?.web_vitals ?? {})
        .map(([metric, values]) => ({ metric, ...values }))
        .sort(
          (a, b) => b.poor_count - a.poor_count || b.avg_value - a.avg_value
        ),
    [telemetrySnapshot]
  )
  const recentRumEvents = telemetrySnapshot?.recent_events ?? []
  const activeAlerts = useMemo<AdminMetricAlert[]>(
    () =>
      [...(alertsSnapshot?.alerts ?? [])].sort((a, b) => {
        const order = { critical: 2, warning: 1 }
        return order[b.severity] - order[a.severity]
      }),
    [alertsSnapshot]
  )
  const metricCards = useMemo<AdminMetricCard[]>(() => {
    if (!snapshot) return []
    const total = snapshot.total_requests
    const errors = snapshot.error_requests
    return [
      card(
        'total',
        copy.metrics.totalRequests,
        total,
        copy.metrics.currentProcessRequests
      ),
      card(
        'errors',
        copy.metrics.errorRequests,
        errors,
        `${formatPercent(total ? errors / total : 0, locale)} ${copy.metrics.errorRate}`,
        errors ? 'danger' : 'success'
      ),
      latencyCard(
        'avg',
        copy.metrics.avgDuration,
        snapshot.avg_duration_ms,
        copy.metrics.latencyCaption
      ),
      latencyCard(
        'p95',
        copy.metrics.p95Duration,
        snapshot.p95_duration_ms,
        copy.metrics.latencyCaption
      ),
      latencyCard(
        'max',
        copy.metrics.peakDuration,
        snapshot.max_duration_ms,
        copy.metrics.latencyCaption
      ),
    ]
  }, [copy, locale, snapshot])
  const telemetryCards = useMemo<AdminMetricCard[]>(() => {
    if (!telemetrySnapshot) return []
    const total = telemetrySnapshot.total_events
    const rejected = telemetrySnapshot.rejected_events
    const names = telemetrySnapshot.events_by_name ?? {}
    const errors =
      (names.global_error ?? 0) +
      (names.unhandled_rejection ?? 0) +
      (names.api_error ?? 0)
    return [
      card(
        'rum-total',
        copy.metrics.rumEvents,
        total,
        copy.metrics.browserTelemetry
      ),
      card(
        'rum-rejected',
        copy.metrics.rejectedEvents,
        rejected,
        `${formatPercent(total ? rejected / total : 0, locale)} ${copy.metrics.rejectedByContract}`,
        rejected ? 'warning' : 'success'
      ),
      card(
        'rum-vitals',
        copy.metrics.webVitals,
        webVitals.length,
        copy.metrics.webVitalsKinds
      ),
      card(
        'rum-errors',
        copy.metrics.browserErrors,
        errors,
        copy.metrics.browserErrorsCaption,
        errors ? 'danger' : 'success'
      ),
    ]
  }, [copy, locale, telemetrySnapshot, webVitals.length])
  const summaries = [
    {
      source: alerts,
      label: copy.metrics.alerts,
      value:
        alertsSnapshot &&
        (alertsSnapshot.alert_count ||
          alertsSnapshot.request_samples ||
          alertsSnapshot.vital_samples)
          ? alertsSnapshot.alert_count
          : undefined,
      caption:
        alertsSnapshot &&
        copy.metrics.severitySummary(
          alertsSnapshot.critical_count,
          alertsSnapshot.warning_count
        ),
      tone: alertsSnapshot?.alert_count ? 'danger' : 'success',
    },
    ...[
      { source: requestHistory, label: copy.metrics.requestHistory },
      { source: rumHistory, label: copy.metrics.rumHistory },
    ].map(({ source, label }) => ({
      source,
      label,
      value: source.snapshot?.snapshot_count,
      caption: source.snapshot && copy.metrics.snapshots(source.snapshot.limit),
      tone: 'default',
    })),
  ]

  return {
    requests,
    telemetry,
    alerts,
    requestHistory,
    rumHistory,
    summaries,
    routes,
    statuses,
    webVitals,
    recentRumEvents,
    activeAlerts,
    metricCards,
    telemetryCards,
    loading: sources.some((source) => source.status === 'loading'),
    refresh: async () => {
      await Promise.all(sources.map((source) => source.refresh()))
    },
    formatNumber,
  }
}

function card(
  key: string,
  label: string,
  value: number,
  caption: string,
  tone: AdminMetricCard['tone'] = 'default'
): AdminMetricCard {
  return { key, label, value: formatNumber(value), tone, caption }
}
function latencyCard(
  key: string,
  label: string,
  value: number,
  caption: string
): AdminMetricCard {
  return {
    ...card(key, label, value, caption, latencyTone(value)),
    value: `${formatNumber(value)}ms`,
  }
}
// Keep formatting a growing list of failures cheap on each page append.
const integer = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 })
const decimal = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const timeOptions: Intl.DateTimeFormatOptions = {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
}
const clocks = {
  zh: new Intl.DateTimeFormat('zh-CN', timeOptions),
  en: new Intl.DateTimeFormat('en-US', timeOptions),
}

export function formatNumber(value: number): string {
  return (value >= 100 ? integer : decimal).format(value)
}
export function formatDateTime(
  value: string | Date | null | undefined,
  locale: 'zh' | 'en' = 'zh'
): string {
  if (!value) return '-'
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? '-' : clocks[locale].format(date)
}
function formatPercent(value: number, locale: 'zh' | 'en'): string {
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'zh-CN', {
    style: 'percent',
    maximumFractionDigits: 2,
  }).format(value)
}
function latencyTone(value: number): AdminMetricCard['tone'] {
  return value >= 1200 ? 'danger' : value >= 500 ? 'warning' : 'success'
}
