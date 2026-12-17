import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'

import { setLocale } from '@/i18n'
import { updateAdminAlert } from '../product-api'
import type { AdminAlertsSnapshot } from '../types'
import { ThresholdReadings } from './ThresholdReadings'

vi.mock('../product-api')
const update = vi.mocked(updateAdminAlert)
beforeEach(() => update.mockReset())

const at = '2026-12-16T10:00:00Z'
const incident = {
  key: 'request_error_rate',
  label: 'Request error rate',
  actual: 0.2,
  threshold: 0.2,
  unit: 'ratio',
  severity: 'critical',
  opened_at: at,
  last_hit_at: at,
  samples: 5,
  stale: false,
} as const
const snapshot = {
  request_samples: 100,
  vital_samples: 10,
  generated_at: at,
  alert_count: 0,
  warning_count: 0,
  critical_count: 0,
  monitor: {
    status: 'running',
    interval_seconds: 60,
    stale_seconds: 180,
    min_samples: 5,
    sampled_at: at,
    evaluated: 2,
    incidents: [incident],
  },
} satisfies AdminAlertsSnapshot

afterEach(async () => {
  vi.useRealTimers()
  await act(() => setLocale('zh'))
})

it('separates periodic incidents, unknown readings and past recoveries from the cumulative snapshot', () => {
  const monitor = {
    ...snapshot.monitor,
    incidents: [
      incident,
      { ...incident, key: 'web_vital_LCP_poor_rate', stale: true },
      {
        ...incident,
        key: 'request_p95_latency_ms',
        recovered_at: '2026-12-16T10:01:00Z',
      },
    ],
  }
  render(<ThresholdReadings snapshot={{ ...snapshot, monitor }} />)
  const panel = within(screen.getByRole('region', { name: '定时告警' }))
  expect(panel.getByText(/严重/)).toBeVisible()
  expect(panel.getByText(/状态未知/)).toBeVisible()
  expect(panel.queryByText(/已恢复/)).toBeNull()
  fireEvent.click(panel.getByRole('button', { name: '恢复记录（1）' }))
  expect(panel.getByText(/已恢复/)).toBeVisible()
  expect(panel.getByText('请求耗时 p95')).toBeVisible()
})

it('expires the last hit by server time and re-evaluates after a refresh', () => {
  vi.useFakeTimers()
  const { rerender, unmount } = render(
    <ThresholdReadings
      snapshot={{ ...snapshot, generated_at: '2026-12-16T10:02:59Z' }}
    />
  )
  expect(screen.getByText(/严重/)).toBeVisible()
  act(() => vi.advanceTimersByTime(1000))
  expect(screen.getByText(/页面数据已过期/)).toBeVisible()
  expect(screen.getByText(/状态未知/)).toBeVisible()
  rerender(<ThresholdReadings snapshot={snapshot} />)
  expect(screen.getByText(/严重/)).toBeVisible()
  unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it.each([
  ['waiting', 'Waiting for the first sample.'],
  ['stale', 'Sampling is stale. Current status unknown.'],
  [
    'unavailable',
    'Sampling or storage failed. Check the service. Records may be incomplete.',
  ],
  ['running', 'Too few samples for any metric in this window.'],
] as const)(
  'shows the %s sampler state in English',
  async (status, message) => {
    await act(() => setLocale('en'))
    render(
      <ThresholdReadings
        snapshot={{
          ...snapshot,
          monitor: { ...snapshot.monitor, evaluated: 0, incidents: [], status },
        }}
      />
    )
    expect(
      within(screen.getByRole('region', { name: 'Periodic alerts' })).getByRole(
        'status'
      )
    ).toHaveTextContent(message)
  }
)

const version = 'a'.repeat(32)
const actionable = {
  ...snapshot,
  monitor: { ...snapshot.monitor, incidents: [{ ...incident, version }] },
}
const record = {
  id: 'record-id',
  key: incident.key,
  label: incident.label,
  opened_at: at,
  acted_at: at,
  actor_id: '42',
  action: 'acknowledge' as const,
}
function readySource() {
  return {
    status: 'ready' as const,
    lastLoadedAt: null,
    snapshot: actionable,
    refresh: vi.fn().mockResolvedValue(undefined),
  }
}

it('serializes writes, passes the displayed version and refreshes after acknowledgement', async () => {
  const pending = Promise.withResolvers<typeof record>()
  update.mockReturnValueOnce(pending.promise)
  const source = readySource()
  render(<ThresholdReadings snapshot={actionable} source={source} />)
  const ack = screen.getByRole('button', { name: '确认告警' })
  fireEvent.click(ack)
  expect(ack).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '静默' }))
  expect(update).toHaveBeenCalledOnce()
  expect(update).toHaveBeenCalledWith(
    { key: incident.key, expected_version: version, action: 'acknowledge' },
    expect.any(AbortSignal)
  )
  expect(source.refresh).not.toHaveBeenCalled()
  await act(async () => pending.resolve(record))
  expect(source.refresh).toHaveBeenCalledOnce()
  expect(screen.getByText('已确认告警')).toBeVisible()
})

it('folds silenced rows, allows ending silence and shows the audit actor', async () => {
  const source = readySource()
  const monitor = {
    ...actionable.monitor,
    actions: [record],
    incidents: [
      {
        ...incident,
        version,
        acknowledged_at: at,
        silenced_until: '2026-12-16T10:15:00Z',
      },
    ],
  }
  update.mockResolvedValueOnce({ ...record, action: 'unsilence' })
  render(
    <ThresholdReadings snapshot={{ ...actionable, monitor }} source={source} />
  )
  expect(screen.queryByRole('button', { name: '解除静默' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '静默中（1）' }))
  expect(screen.queryByRole('button', { name: '确认告警' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '解除静默' }))
  await waitFor(() => expect(source.refresh).toHaveBeenCalledOnce())
  expect(update).toHaveBeenCalledWith(
    { key: incident.key, expected_version: version, action: 'unsilence' },
    expect.any(AbortSignal)
  )
  fireEvent.click(screen.getByRole('button', { name: '操作记录 (1)' }))
  expect(screen.getByText(/管理员 #42/)).toBeVisible()
})

it('restores a muted row at its deadline without an extra write', () => {
  vi.useFakeTimers()
  const monitor = {
    ...actionable.monitor,
    incidents: [
      { ...incident, version, silenced_until: '2026-12-16T10:00:01Z' },
    ],
  }
  render(
    <ThresholdReadings
      snapshot={{ ...actionable, monitor }}
      source={readySource()}
    />
  )
  expect(screen.getByRole('button', { name: '静默中（1）' })).toBeVisible()
  act(() => vi.advanceTimersByTime(1000))
  expect(screen.getByRole('button', { name: '静默' })).toBeEnabled()
  expect(update).not.toHaveBeenCalled()
})

it.each([
  [409, '告警状态已变化'],
  [503, '未能确认操作结果'],
])(
  'rechecks the incident after a %s without exposing server errors',
  async (status, message) => {
    const source = readySource()
    update.mockRejectedValueOnce({ status, message: 'private' })
    render(<ThresholdReadings snapshot={actionable} source={source} />)
    fireEvent.click(screen.getByRole('button', { name: '静默' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(String(message))
    expect(screen.queryByText(/private/)).toBeNull()
    expect(update).toHaveBeenCalledWith(
      {
        key: incident.key,
        expected_version: version,
        action: 'silence',
        minutes: 15,
      },
      expect.any(AbortSignal)
    )
    expect(source.refresh).toHaveBeenCalledOnce()
  }
)

it('blocks stale and unavailable rows and aborts pending requests on unmount', async () => {
  const source = readySource()
  const { rerender, unmount } = render(
    <ThresholdReadings
      snapshot={{
        ...actionable,
        monitor: { ...actionable.monitor, status: 'unavailable' },
      }}
      source={source}
    />
  )
  expect(screen.queryByRole('button', { name: '确认告警' })).toBeNull()
  rerender(
    <ThresholdReadings
      snapshot={{
        ...actionable,
        monitor: {
          ...actionable.monitor,
          incidents: [{ ...incident, version, stale: true }],
        },
      }}
      source={source}
    />
  )
  expect(screen.queryByRole('button', { name: '确认告警' })).toBeNull()
  rerender(
    <ThresholdReadings
      snapshot={actionable}
      source={{ ...source, status: 'error' }}
    />
  )
  expect(screen.getByRole('button', { name: '确认告警' })).toBeDisabled()
  rerender(<ThresholdReadings snapshot={actionable} source={source} />)
  const pending = Promise.withResolvers<typeof record>()
  update.mockReturnValueOnce(pending.promise)
  fireEvent.click(screen.getByRole('button', { name: '确认告警' }))
  const signal = update.mock.calls[0][1]
  unmount()
  expect(signal.aborted).toBe(true)
  await act(async () => pending.resolve(record))
  expect(source.refresh).not.toHaveBeenCalled()
})
