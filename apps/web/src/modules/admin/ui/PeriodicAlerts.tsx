import { useEffect, useState } from 'react'
import { SwCollapsible } from '@sun-world/ui/sw-collapsible'

import { formatDateTime, formatNumber } from '../composables/useAdminMetrics'
import { useManageLocale } from '../manageCopy'
import type { AdminAlertsSnapshot } from '../types'
import type { AlertControls } from '../composables/useAlertActions'
import { ActionFeedback, AlertHistory, IncidentActions } from './AlertActions'
import { alertLabel, quantity } from './alert-format'

type Monitor = NonNullable<AdminAlertsSnapshot['monitor']>
type Incident = Monitor['incidents'][number]

const labels = {
  zh: {
    title: '定时告警',
    waiting: '等待首次采样。',
    unavailable: '采样或状态保存异常，请检查服务。记录可能不完整。',
    stale: '采样已过期，无法判断当前状态。',
    outdated: '页面数据已过期，请刷新。',
    insufficient: '本轮各项样本均不足。',
    evaluated: (n: number) => `本轮评估 ${n} 项指标。`,
    rules: (m: Monitor) =>
      `每 ${m.interval_seconds} 秒采样，每项至少 ${m.min_samples} 个样本。${m.stale_seconds} 秒无有效样本即过期。每项保留最近一次告警。`,
    sampled: '最近采样',
    unknown: '状态未知',
    critical: '严重',
    warning: '警告',
    opened: '首次触发',
    last: '最近触发',
    samples: (n: string) => `${n} 个样本`,
    threshold: '阈值',
    recovered: '已恢复',
    muted: (n: number) => `静默中（${n}）`,
    hint: '静默仅折叠这条告警，采样继续。升级为严重时会重新显示。',
    history: (n: number) => `恢复记录（${n}）`,
  },
  en: {
    title: 'Periodic alerts',
    waiting: 'Waiting for the first sample.',
    unavailable:
      'Sampling or storage failed. Check the service. Records may be incomplete.',
    stale: 'Sampling is stale. Current status unknown.',
    outdated: 'Snapshot expired. Refresh this page.',
    insufficient: 'Too few samples for any metric in this window.',
    evaluated: (n: number) => `Metrics evaluated in this window: ${n}.`,
    rules: (m: Monitor) =>
      `Every ${m.interval_seconds}s, minimum ${m.min_samples} samples per metric. Stale after ${m.stale_seconds}s without sufficient data. Latest incident per metric only.`,
    sampled: 'Last sample',
    unknown: 'Status unknown',
    critical: 'Critical',
    warning: 'Warning',
    opened: 'First breach',
    last: 'Last breach',
    samples: (n: string) => `${n} samples`,
    threshold: 'threshold',
    recovered: 'Recovered',
    muted: (n: number) => `Silenced (${n})`,
    hint: 'Silence folds this alert while sampling continues. Escalation to critical brings it back.',
    history: (n: number) => `Recoveries (${n})`,
  },
}

function IncidentRow({
  incident,
  outdated,
  controls,
  muted = false,
}: {
  controls?: AlertControls
  muted?: boolean
  incident: Incident
  outdated: boolean
}) {
  const locale = useManageLocale()
  const text = labels[locale]
  const recovered = incident.recovered_at
  const unknown = outdated || incident.stale
  const severity = unknown ? text.unknown : text[incident.severity]
  const tone = unknown ? 'warning' : incident.severity
  return (
    <li>
      <strong>
        {!recovered && (
          <span className={'threshold-' + tone}>{severity} · </span>
        )}
        {alertLabel(incident, locale === 'zh')}
      </strong>
      <span>
        {quantity(incident.actual, incident.unit)} / {text.threshold}{' '}
        {quantity(incident.threshold, incident.unit)} ·{' '}
        {text.samples(formatNumber(incident.samples))}
      </span>
      <small>
        {text.opened} {formatDateTime(incident.opened_at, locale)}
        {incident.last_hit_at !== incident.opened_at && (
          <>
            {' '}
            · {text.last} {formatDateTime(incident.last_hit_at, locale)}
          </>
        )}
        {recovered && (
          <>
            {' '}
            · {text.recovered} {formatDateTime(recovered, locale)}
          </>
        )}
      </small>
      {controls && (
        <IncidentActions
          incident={incident}
          muted={muted}
          available={!unknown}
          controls={controls}
        />
      )}
    </li>
  )
}

export function PeriodicAlerts({
  monitor,
  generatedAt,
  controls,
}: {
  controls: AlertControls
  monitor: Monitor
  generatedAt: string
}) {
  const locale = useManageLocale()
  const text = labels[locale]
  const [outdated, setOutdated] = useState(false)
  const {
    status,
    sampled_at: sampledAt,
    incidents,
    evaluated,
    stale_seconds: staleSeconds,
  } = monitor
  const open = incidents.filter((i) => !i.recovered_at)
  const [asOf, setAsOf] = useState(() => Date.parse(generatedAt))
  const deadline = Math.min(
    ...open
      .map((i) => Date.parse(i.silenced_until ?? ''))
      .filter((t) => t > asOf)
  )
  useEffect(() => {
    if (!Number.isFinite(deadline)) return
    const timer = window.setTimeout(() => setAsOf(deadline), deadline - asOf)
    return () => window.clearTimeout(timer)
  }, [deadline, asOf])
  const recovered = incidents.filter((i) => i.recovered_at)
  // Use the server's clock for the snapshot age even if the browser clock is off.
  const oldest = Math.min(
    Date.parse(sampledAt ?? generatedAt),
    ...open.filter((i) => !i.stale).map((i) => Date.parse(i.last_hit_at))
  )
  useEffect(() => {
    if (status !== 'running' && status !== 'waiting') return
    const delay = oldest + staleSeconds * 1000 - Date.parse(generatedAt)
    const timer = window.setTimeout(() => setOutdated(true), Math.max(0, delay))
    return () => window.clearTimeout(timer)
  }, [generatedAt, oldest, staleSeconds, status])

  let summary = evaluated ? text.evaluated(evaluated) : text.insufficient
  if (status !== 'running') summary = text[status]
  if (outdated) summary = text.outdated
  const uncertain = outdated || status === 'stale' || status === 'unavailable'
  const muted = open.filter(
    (i) =>
      !uncertain &&
      !i.stale &&
      i.silenced_until &&
      Date.parse(i.silenced_until) > asOf
  )
  const visible = open.filter((i) => !muted.includes(i))
  return (
    <section
      className="threshold-readings periodic-alerts"
      aria-label={text.title}
    >
      <strong>{text.title}</strong>
      <p role="status" className={uncertain ? 'threshold-warning' : undefined}>
        {summary}
      </p>
      <ActionFeedback feedback={controls.feedback} />
      {open.some((i) => i.version) && <small>{text.hint}</small>}
      {visible.length > 0 && (
        <ul>
          {visible.map((incident) => (
            <IncidentRow
              key={incident.key}
              incident={incident}
              controls={controls}
              outdated={uncertain}
            />
          ))}
        </ul>
      )}
      {muted.length > 0 && (
        <SwCollapsible trigger={text.muted(muted.length)}>
          <ul>
            {muted.map((incident) => (
              <IncidentRow
                key={incident.key}
                incident={incident}
                controls={controls}
                muted
                outdated={false}
              />
            ))}
          </ul>
        </SwCollapsible>
      )}
      {recovered.length > 0 && (
        <SwCollapsible trigger={text.history(recovered.length)}>
          <ul>
            {recovered.map((incident) => (
              <IncidentRow
                key={incident.key}
                incident={incident}
                outdated={false}
              />
            ))}
          </ul>
        </SwCollapsible>
      )}
      <AlertHistory actions={monitor.actions} />
      {sampledAt && (
        <small>
          {text.sampled}{' '}
          <time dateTime={sampledAt}>{formatDateTime(sampledAt, locale)}</time>
        </small>
      )}
      <small>{text.rules(monitor)}</small>
    </section>
  )
}
