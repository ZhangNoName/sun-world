import { useState } from 'react'
import { SwButton } from '@sun-world/ui/sw-button'
import { SwCollapsible } from '@sun-world/ui/sw-collapsible'
import { SwSelect } from '@sun-world/ui/sw-select'

import { formatDateTime } from '../composables/useAdminMetrics'
import type { AlertControls } from '../composables/useAlertActions'
import { useManageLocale } from '../manageCopy'
import type { AdminAlertsSnapshot } from '../types'
import { alertLabel } from './alert-format'

type Monitor = NonNullable<AdminAlertsSnapshot['monitor']>
type Incident = Monitor['incidents'][number]
const durations = [15, 60, 240] as const
const labels = {
  zh: {
    actions: '处理',
    ack: '确认告警',
    acknowledged: '已确认',
    duration: '静默时长',
    options: ['15 分钟', '1 小时', '4 小时'],
    mute: '静默',
    cancel: '解除静默',
    until: '静默至',
    history: '操作记录',
    actor: '管理员',
    opened: '首次触发',
    acknowledge: '已确认告警',
    silence: '已设置静默',
    unsilence: '已解除静默',
    conflict: '告警状态已变化，操作未执行。请核对最新状态。',
    error: '未能确认操作结果，请核对操作记录和最新状态。',
  },
  en: {
    actions: 'Manage',
    ack: 'Acknowledge',
    acknowledged: 'Acknowledged',
    duration: 'Silence duration',
    options: ['15 minutes', '1 hour', '4 hours'],
    mute: 'Silence',
    cancel: 'End silence',
    until: 'Silenced until',
    history: 'Action history',
    actor: 'Admin',
    opened: 'First breach',
    acknowledge: 'Alert acknowledged',
    silence: 'Silence started',
    unsilence: 'Silence ended',
    conflict:
      'The alert changed. Nothing was applied. Review the latest status.',
    error:
      'Could not confirm the outcome. Check action history and the latest status.',
  },
}

export function IncidentActions({
  incident,
  controls,
  muted,
  available,
}: {
  incident: Incident
  controls: AlertControls
  muted: boolean
  available: boolean
}) {
  const locale = useManageLocale()
  const text = labels[locale]
  const [minutes, setMinutes] = useState<(typeof durations)[number]>(15)
  const version = incident.version
  const target = alertLabel(incident, locale === 'zh')
  const command = { key: incident.key, expected_version: version ?? '' }
  return (
    <>
      {incident.acknowledged_at && (
        <small>
          {text.acknowledged} {formatDateTime(incident.acknowledged_at, locale)}
        </small>
      )}
      {muted && (
        <small>
          {text.until} {formatDateTime(incident.silenced_until, locale)}
        </small>
      )}
      {available && version && (
        <div
          className="incident-actions"
          role="group"
          aria-label={text.actions + ' ' + target}
        >
          {!incident.acknowledged_at && (
            <SwButton
              variant="outline"
              size="sm"
              disabled={controls.disabled}
              onClick={() =>
                void controls.submit({ ...command, action: 'acknowledge' })
              }
            >
              {text.ack}
            </SwButton>
          )}
          {muted ? (
            <SwButton
              variant="outline"
              size="sm"
              disabled={controls.disabled}
              onClick={() =>
                void controls.submit({ ...command, action: 'unsilence' })
              }
            >
              {text.cancel}
            </SwButton>
          ) : (
            <>
              <SwSelect
                size="sm"
                label={text.duration}
                hideVisibleLabel
                value={String(minutes)}
                disabled={controls.disabled}
                options={durations.map((m, index) => ({
                  label: text.options[index],
                  value: String(m),
                }))}
                onValueChange={(value) =>
                  setMinutes(durations.find((m) => String(m) === value) ?? 15)
                }
              />
              <SwButton
                variant="outline"
                size="sm"
                disabled={controls.disabled}
                onClick={() =>
                  void controls.submit({
                    ...command,
                    action: 'silence',
                    minutes,
                  })
                }
              >
                {text.mute}
              </SwButton>
            </>
          )}
        </div>
      )}
    </>
  )
}

export function ActionFeedback({
  feedback,
}: {
  feedback: AlertControls['feedback']
}) {
  const text = labels[useManageLocale()]
  if (!feedback) return null
  const failed = feedback === 'error' || feedback === 'conflict'
  return <p role={failed ? 'alert' : 'status'}>{text[feedback]}</p>
}

export function AlertHistory({ actions }: { actions: Monitor['actions'] }) {
  const locale = useManageLocale()
  const text = labels[locale]
  if (!actions?.length) return null
  return (
    <SwCollapsible trigger={text.history + ' (' + actions.length + ')'}>
      <ul className="incident-history">
        {actions.map((record) => (
          <li key={record.id}>
            <strong>
              {alertLabel(record, locale === 'zh')} · {text[record.action]}
            </strong>
            <span>
              {text.actor} #{record.actor_id} ·{' '}
              {formatDateTime(record.acted_at, locale)}
            </span>
            <small>
              {text.opened} {formatDateTime(record.opened_at, locale)}
              {record.silenced_until && (
                <>
                  {' '}
                  · {text.until} {formatDateTime(record.silenced_until, locale)}
                </>
              )}
            </small>
          </li>
        ))}
      </ul>
    </SwCollapsible>
  )
}
