import { act, renderHook, waitFor } from '@testing-library/react'
import * as api from '../api'
import { useAdminMetrics, useAdminRequestMetrics } from './useAdminMetrics'

vi.mock('../api')

const metrics = {
  total_requests: 10,
  error_requests: 1,
  avg_duration_ms: 120,
  p50_duration_ms: 90,
  p95_duration_ms: 300,
  p99_duration_ms: 500,
  max_duration_ms: 800,
  generated_at: '2026-07-17T00:00:00Z',
  routes: [],
  statuses: [],
}

describe('useAdminMetrics', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(api.fetchAdminMetrics).mockResolvedValue(metrics)
    vi.mocked(api.fetchAdminTelemetry).mockResolvedValue({
      accepted_events: 2,
      rejected_events: 0,
      total_events: 2,
      started_at: '2026-07-17T00:00:00Z',
      generated_at: '2026-07-17T00:00:00Z',
      web_vitals: {},
    })
    vi.mocked(api.fetchAdminAlerts).mockResolvedValue({
      request_samples: 28,
      vital_samples: 0,
      alert_count: 1,
      critical_count: 1,
      warning_count: 0,
      generated_at: '2026-07-17T00:00:00Z',
      alerts: [
        {
          key: 'latency',
          label: 'Latency',
          severity: 'critical',
          actual: 800,
          threshold: 500,
          unit: 'ms',
        },
      ],
    })
    vi.mocked(api.fetchAdminMetricsHistory).mockImplementation(
      async (kind) => ({
        kind,
        limit: 20,
        snapshot_count: 1,
        snapshots: [{}],
      })
    )
  })

  it('loads all snapshots once per refresh and exposes alert/history cards', async () => {
    const { result } = renderHook(() => useAdminMetrics())
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.metricCards[0]?.value).toBe('10')
    expect(result.current.activeAlerts[0]?.severity).toBe('critical')
    expect(api.fetchAdminMetricsHistory).toHaveBeenCalledTimes(2)

    await act(() => result.current.refresh())
    expect(api.fetchAdminMetricsHistory).toHaveBeenCalledTimes(4)
  })

  it('returns ready sources while a slow request is pending and isolates its failure', async () => {
    const pending = Promise.withResolvers<typeof metrics>()
    vi.mocked(api.fetchAdminMetrics).mockReturnValueOnce(pending.promise)
    const { result } = renderHook(useAdminMetrics)
    await waitFor(() => expect(result.current.alerts.status).toBe('ready'))
    expect(result.current.activeAlerts[0]?.label).toBe('Latency')
    expect(result.current.metricCards).toEqual([])
    expect(result.current.requests.status).toBe('loading')
    await act(async () => pending.reject(new Error('offline')))
    expect(result.current.requests.status).toBe('error')
    expect(result.current.metricCards).toEqual([])
    expect(result.current.telemetryCards[0].value).toBe('2')
    await act(() => result.current.requests.refresh())
    expect(result.current.metricCards[0].value).toBe('10')
    expect(api.fetchAdminAlerts).toHaveBeenCalledOnce()
    expect(api.fetchAdminMetricsHistory).toHaveBeenCalledTimes(2)
  })

  it('keeps the successful response and its time when a later refresh fails', async () => {
    const { result } = renderHook(useAdminMetrics)
    await waitFor(() => expect(result.current.loading).toBe(false))
    const previous = result.current.requests
    vi.mocked(api.fetchAdminMetrics).mockRejectedValueOnce({
      requestId: 'failed-refresh',
    })
    await act(() => result.current.refresh())
    expect(result.current.requests.status).toBe('error')
    expect(result.current.requests.requestId).toBe('failed-refresh')
    expect(result.current.requests.snapshot).toBe(previous.snapshot)
    expect(result.current.requests.lastLoadedAt).toBe(previous.lastLoadedAt)
    expect(result.current.metricCards[0].value).toBe('10')
  })

  it('cancels superseded and unmounted requests and ignores delayed responses', async () => {
    const first = Promise.withResolvers<typeof metrics>()
    const last = Promise.withResolvers<typeof metrics>()
    const fetch = vi
      .mocked(api.fetchAdminMetrics)
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(metrics)
      .mockReturnValueOnce(last.promise)
    const { result, unmount } = renderHook(useAdminRequestMetrics)
    await act(() => result.current.refresh())
    expect(fetch.mock.calls[0][0]?.aborted).toBe(true)
    await act(async () => first.resolve({ ...metrics, total_requests: 999 }))
    expect(result.current.snapshot?.total_requests).toBe(10)
    act(() => {
      void result.current.refresh()
    })
    unmount()
    expect(fetch.mock.calls[2][0]?.aborted).toBe(true)
    last.reject(new Error('cancelled'))
  })
})
