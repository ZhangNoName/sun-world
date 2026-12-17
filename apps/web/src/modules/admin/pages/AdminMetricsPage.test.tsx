import {
  act,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router'

import { setLocale } from '@/i18n'
import { ThemeProvider } from '@/shared/design/theme'
import * as api from '../api'
import {
  fetchAiRunMetrics,
  fetchAiRunOutcomes,
  fetchPendingComments,
  fetchRecentPublications,
} from '../product-api'
import { AdminChartsPage } from './AdminChartsPage'
import { AdminMetricsPage } from './AdminMetricsPage'

vi.mock('../api')
vi.mock('../product-api')
vi.mock('../ui/ChartsCard', () => ({
  ChartsCard: ({
    label,
    options,
  }: {
    label: string
    options: { xAxis: { data: string[] } }
  }) => (
    <div role="img" aria-label={label}>
      {options.xAxis.data.join(', ')}
    </div>
  ),
}))

const generatedAt = '2026-07-17T00:00:00Z'
const timing = {
  avg_duration_ms: 125,
  p50_duration_ms: 95,
  p95_duration_ms: 310,
  p99_duration_ms: 510,
  max_duration_ms: 820,
}
const metrics = {
  ...timing,
  total_requests: 28,
  error_requests: 1,
  generated_at: generatedAt,
  routes: [
    { ...timing, method: 'GET', route: '/healthz', error_count: 1, count: 28 },
  ],
  statuses: [{ status: 200, count: 27 }],
}
const requests = vi.mocked(api.fetchAdminMetrics)
const telemetry = vi.mocked(api.fetchAdminTelemetry)
const alerts = vi.mocked(api.fetchAdminAlerts)
const history = vi.mocked(api.fetchAdminMetricsHistory)
const outcomes = vi.mocked(fetchAiRunOutcomes)
const pending = vi.mocked(fetchPendingComments)
const recent = vi.mocked(fetchRecentPublications)
const article = {
  id: 7,
  title: '示例文章',
  author: '作者',
  created_at: '2026-07-17T10:00:00',
}

function showOverview() {
  render(
    <MemoryRouter>
      <AdminChartsPage />
    </MemoryRouter>,
    { wrapper: ThemeProvider }
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  pending.mockResolvedValue({
    pending_count: 4,
    archived_count: 1,
    oldest_at: generatedAt,
  })
  recent.mockResolvedValue({ items: [article], next_cursor: 'before' })
  outcomes.mockResolvedValue({
    started_at: '2026-07-16T00:00:00Z',
    ended_at: generatedAt,
    completed: 11,
    cancelled: 2,
    failed: 3,
    input_tokens: 930,
    output_tokens: 150,
    unknown_usage: 5,
    failures: [],
    next_cursor: null,
    incomplete: false,
  })
  requests.mockResolvedValue(metrics)
  telemetry.mockResolvedValue({
    accepted_events: 2,
    rejected_events: 0,
    total_events: 2,
    started_at: generatedAt,
    generated_at: generatedAt,
    web_vitals: {},
  })
  alerts.mockResolvedValue({
    request_samples: 28,
    vital_samples: 0,
    alert_count: 0,
    critical_count: 0,
    warning_count: 0,
    generated_at: generatedAt,
    alerts: [],
  })
  history.mockImplementation(async (kind) => ({
    kind,
    limit: 20,
    snapshot_count: kind === 'rum' ? 4 : 7,
  }))
})

afterEach(async () => {
  await act(() => setLocale('zh'))
})

it('loads the daily summary without failure rows or process metrics and keeps the request chart on refresh failure', async () => {
  showOverview()
  expect(await screen.findByRole('img')).toHaveTextContent('/healthz')
  expect(screen.getByText('1. GET /healthz')).toBeVisible()
  expect(screen.getByText(/平均耗时 125 ms/)).toBeVisible()
  const timestamp = screen.getByText(/更新于/).getAttribute('datetime')
  expect(timestamp).toBeTruthy()
  expect(requests).toHaveBeenCalledOnce()
  expect(outcomes).toHaveBeenCalledWith({ limit: 0 }, expect.any(AbortSignal))
  expect(fetchAiRunMetrics).not.toHaveBeenCalled()
  const summary = within(screen.getByRole('region', { name: /普通聊天/ }))
  expect(summary.getByText('16')).toBeVisible()
  expect(summary.getByText('3')).toBeVisible()
  expect(summary.queryByText('输入 Token')).toBeNull()
  expect(summary.getByRole('link', { name: '查看失败明细' })).toHaveAttribute(
    'href',
    '/manage/ai/operations#failures'
  )
  expect(telemetry).not.toHaveBeenCalled()
  await waitFor(() => expect(alerts).toHaveBeenCalledOnce())
  expect(history).not.toHaveBeenCalled()
  requests.mockRejectedValueOnce(new Error('sensitive response'))
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '显示上次成功加载的数据'
  )
  expect(screen.getByRole('img')).toHaveTextContent('/healthz')
  expect(screen.getByText(/更新于/)).toHaveAttribute('datetime', timestamp)
  expect(screen.queryByText('sensitive response')).toBeNull()
  requests.mockResolvedValueOnce({ ...metrics, routes: [] })
  fireEvent.click(screen.getByRole('button', { name: '重试加载接口请求' }))
  expect(await screen.findByText('暂无路由数据。')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(outcomes).toHaveBeenCalledOnce()
})

it('retries only the unavailable chat summary and never reports zero failures on a failed load', async () => {
  outcomes.mockRejectedValueOnce(new Error('private details'))
  showOverview()
  const summary = within(screen.getByRole('region', { name: /普通聊天/ }))
  expect(await summary.findByRole('alert')).toHaveTextContent('加载失败')
  expect(summary.queryByText('0')).toBeNull()
  expect(summary.queryByText(/暂无/)).toBeNull()
  expect(screen.getByRole('img')).toHaveTextContent('/healthz')
  fireEvent.click(summary.getByRole('button', { name: /重试加载/ }))
  expect(await summary.findByText('11')).toBeVisible()
  expect(requests).toHaveBeenCalledOnce()
  expect(outcomes).toHaveBeenCalledTimes(2)
})

it('isolates a failed RUM history and retries only that source in the current language', async () => {
  history
    .mockResolvedValueOnce({ kind: 'request', limit: 20, snapshot_count: 7 })
    .mockRejectedValueOnce({ requestId: 'req-rum' })
  render(<AdminMetricsPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('RUM 历史加载失败')
  expect(screen.getByRole('alert')).toHaveTextContent('req-rum')
  expect(screen.getByText('GET /healthz')).toBeVisible()
  expect(screen.getByText('总请求')).toBeVisible()
  expect(screen.getByText('当前进程未触发阈值。')).toBeVisible()
  expect(
    within(screen.getByRole('article', { name: '请求历史' })).getByText('7')
  ).toBeVisible()
  expect(
    within(screen.getByRole('article', { name: 'RUM 历史' })).queryByText('0')
  ).toBeNull()
  await act(() => setLocale('en'))
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Could not load RUM history.'
  )
  expect(screen.getByRole('alert')).toHaveTextContent('Request ID req-rum')
  expect(screen.getAllByText(/Updated /)).toHaveLength(4)
  fireEvent.click(
    screen.getByRole('button', { name: 'Retry loading RUM history' })
  )
  expect(
    await within(
      screen.getByRole('article', { name: 'RUM history' })
    ).findByText('4')
  ).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getAllByText(/Updated /)).toHaveLength(5)
  expect(requests).toHaveBeenCalledOnce()
  expect(telemetry).toHaveBeenCalledOnce()
  expect(alerts).toHaveBeenCalledOnce()
  expect(history.mock.calls.map(([kind]) => kind)).toEqual([
    'request',
    'rum',
    'rum',
  ])
})

it('keeps the request panels visible without reporting a false all-clear on independent failures', async () => {
  alerts.mockRejectedValueOnce(new Error('offline'))
  telemetry.mockRejectedValueOnce(new Error('offline'))
  render(<AdminMetricsPage />)
  expect(await screen.findByText('GET /healthz')).toBeVisible()
  expect(screen.getAllByRole('alert')).toHaveLength(2)
  expect(screen.queryByText('当前进程未触发阈值。')).toBeNull()
  expect(screen.queryByText('暂无浏览器性能数据。')).toBeNull()
  expect(screen.queryByText('RUM 事件')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重试加载进程阈值命中' }))
  expect(await screen.findByText('当前进程未触发阈值。')).toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent('浏览器遥测事件加载失败')
  expect(requests).toHaveBeenCalledOnce()
  expect(telemetry).toHaveBeenCalledOnce()
})

it('links to the pending queue, pages by publication cursor and restores focus', async () => {
  recent
    .mockResolvedValueOnce({ items: [article], next_cursor: 'before' })
    .mockResolvedValueOnce({
      items: [{ ...article, id: 6, title: '历史文章' }],
      next_cursor: null,
    })
  showOverview()
  const panel = within(
    await screen.findByRole('region', { name: '待审核评论' })
  )
  expect(await panel.findByText('4')).toBeVisible()
  expect(panel.getByText(/1 条来自已归档/)).toBeVisible()
  expect(panel.getByRole('link')).toHaveAttribute(
    'href',
    '/manage/content/comments?status=pending'
  )
  expect(screen.getByRole('link', { name: article.title })).toHaveAttribute(
    'href',
    '/blog/7'
  )
  fireEvent.click(screen.getByRole('button', { name: '更早发布' }))
  expect(await screen.findByText('历史文章')).toBeVisible()
  expect(screen.getByRole('heading', { name: '近期发布' })).toHaveFocus()
  expect(recent).toHaveBeenLastCalledWith(expect.any(AbortSignal), 'before')
  fireEvent.click(screen.getByRole('button', { name: '较新发布' }))
  expect(await screen.findByText(article.title)).toBeVisible()
  expect(recent).toHaveBeenCalledTimes(3)
  expect(pending).toHaveBeenCalledOnce()
})

it('distinguishes no observations, empty queues and content outages', async () => {
  pending.mockRejectedValueOnce(new Error('private')).mockResolvedValueOnce({
    pending_count: 0,
    oldest_at: null,
    archived_count: 0,
  })
  alerts.mockResolvedValueOnce({
    alert_count: 0,
    warning_count: 0,
    critical_count: 0,
    generated_at: generatedAt,
    request_samples: 0,
    vital_samples: 0,
    alerts: [],
  })
  recent.mockResolvedValueOnce({ items: [], next_cursor: null })
  showOverview()
  expect(await screen.findByText('暂无请求或网页性能样本。')).toBeVisible()
  expect(screen.getByText('暂无公开文章。')).toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent('待审核评论加载失败')
  expect(screen.queryByText('暂无待审核评论。')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重试加载待审核评论' }))
  expect(await screen.findByText('暂无待审核评论。')).toBeVisible()
  expect(alerts).toHaveBeenCalledOnce()
  expect(recent).toHaveBeenCalledOnce()
})

it('keeps stale publications on refresh failure and formats threshold ratios', async () => {
  alerts.mockResolvedValueOnce({
    alert_count: 1,
    warning_count: 1,
    critical_count: 0,
    generated_at: generatedAt,
    request_samples: 100,
    vital_samples: 0,
    alerts: [
      {
        key: 'request_error_rate',
        label: 'Request error rate',
        severity: 'warning',
        actual: 0.065,
        threshold: 0.05,
        unit: 'ratio',
      },
    ],
  })
  showOverview()
  expect(await screen.findByText(/6.5% \/ 阈值 5%/)).toBeVisible()
  recent.mockRejectedValueOnce(new Error('private'))
  fireEvent.click(screen.getByRole('button', { name: '刷新近期发布' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '显示上次成功加载的数据'
  )
  expect(screen.getByText(article.title)).toBeVisible()
  expect(screen.getByRole('button', { name: '更早发布' })).toBeDisabled()
  await act(() => setLocale('en'))
  expect(
    screen.getByRole('heading', { name: 'Recent publications' })
  ).toBeVisible()
  expect(screen.getByText('Request error rate')).toBeVisible()
})
