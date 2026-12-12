import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router'

import { setLocale } from '@/i18n'
import { fetchAdminLogs } from '../api'
import { fetchDictionary } from '../data/dictionaryRepository'
import {
  fetchAiRunMetrics,
  fetchAiRunOutcomes,
  type AiRunOutcomes,
} from '../product-api'
import AiOperationsPage from './AiOperationsPage'
import ManageLogsDataPage from './ManageLogsDataPage'

vi.mock('../product-api')
vi.mock('../api')
vi.mock('../data/dictionaryRepository')

const metrics = vi.mocked(fetchAiRunMetrics)
const outcomes = vi.mocked(fetchAiRunOutcomes)
const logs = vi.mocked(fetchAdminLogs)
const processTotals = {
  started_at: '2026-09-07T00:00:00Z',
  started: 10,
  active: 1,
  completed: 5,
  failed: 3,
  cancelled: 1,
  sample_count: 9,
  p95_duration_ms: 123,
}
const failure = {
  run_id: 'a'.repeat(32),
  finished_at: '2026-12-12T08:03:00Z',
  duration_ms: 372,
  code: 'AI_PROVIDER_FAILED' as const,
  request_id: 'run-01',
}
const daily: AiRunOutcomes = {
  started_at: '2026-12-11T10:00:00Z',
  ended_at: '2026-12-12T10:00:00Z',
  completed: 11,
  failed: 4,
  cancelled: 2,
  unknown_usage: 6,
  input_tokens: 18900,
  output_tokens: 0,
  failures: [failure],
  next_cursor: 'first-cursor',
  incomplete: false,
}
const empty = {
  ...daily,
  completed: 0,
  failed: 0,
  cancelled: 0,
  unknown_usage: 0,
  input_tokens: null,
  output_tokens: null,
  failures: [],
  next_cursor: null,
}

function showOperations(hash = '') {
  render(
    <MemoryRouter initialEntries={['/manage/ai/operations' + hash]}>
      <Routes>
        <Route path="/manage/ai/operations" element={<AiOperationsPage />} />
        <Route path="/manage/system/logs" element={<ManageLogsDataPage />} />
      </Routes>
    </MemoryRouter>
  )
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const region = (name: string | RegExp) =>
  within(screen.getByRole('region', { name }))

beforeEach(() => {
  vi.resetAllMocks()
  metrics.mockResolvedValue(processTotals)
  outcomes.mockResolvedValue(daily)
  vi.mocked(fetchDictionary).mockResolvedValue([])
})
afterEach(async () => {
  await act(() => setLocale('zh'))
})

it('separates the process counters from recorded results, elapsed times and partially reported usage', async () => {
  outcomes.mockResolvedValueOnce({ ...daily, incomplete: true })
  metrics.mockRejectedValueOnce(new Error('private error'))
  showOperations('#failures')
  const details = await screen.findByRole('region', { name: '失败明细' })
  expect(details).toHaveFocus()
  expect(outcomes).toHaveBeenCalledWith({ limit: 20 }, expect.any(AbortSignal))
  const summary = region(/近 24 小时/)
  expect(summary.getByText('17')).toBeVisible()
  expect(summary.getByText('6 / 17')).toBeVisible()
  expect(summary.getByText('18,900')).toBeVisible()
  expect(summary.getByText('0')).toBeVisible()
  expect(summary.getByText(/不用于计费/)).toBeVisible()
  expect(summary.getByText(/可能不完整/)).toBeVisible()
  expect(
    summary.getByText(/结束时间/).querySelectorAll('time')[0]
  ).toHaveAttribute('datetime', daily.started_at)
  expect(
    summary.getByText(/结束时间/).querySelectorAll('time')[1]
  ).toHaveAttribute('datetime', daily.ended_at)
  expect(details).toHaveTextContent('AI_PROVIDER_FAILED')
  expect(details).toHaveTextContent('372 ms')
  const process = region('当前进程累计')
  expect(process.getByRole('alert')).toHaveTextContent('加载失败')
  expect(process.queryByText('0')).toBeNull()
  expect(screen.queryByText('private error')).toBeNull()
  fireEvent.click(button('重试加载当前进程累计'))
  expect(await process.findByText('123 ms')).toBeVisible()
  expect(process.getByText(/重启归零/)).toBeVisible()
  expect(process.getByText(/最近 500 次/)).toBeVisible()
  metrics.mockRejectedValueOnce(new Error('offline'))
  fireEvent.click(button('刷新进程指标'))
  expect(await process.findByRole('alert')).toHaveTextContent(
    '显示上次成功加载的数据'
  )
  expect(process.getByText('123 ms')).toBeVisible()
  expect(outcomes).toHaveBeenCalledOnce()
})

it('does not claim zero or no failures until the daily snapshot actually loads', async () => {
  outcomes
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce(empty)
  metrics.mockResolvedValueOnce({
    ...processTotals,
    sample_count: 0,
    p95_duration_ms: 0,
  })
  showOperations()
  const summary = region(/近 24 小时/)
  expect(await summary.findByRole('alert')).toHaveTextContent('加载失败')
  expect(summary.queryByText('0')).toBeNull()
  expect(summary.queryByText(/暂无/)).toBeNull()
  expect(screen.queryByRole('region', { name: '失败明细' })).toBeNull()
  expect(region('当前进程累计').getByText('—')).toBeVisible()
  fireEvent.click(button(/重试加载普通聊天/))
  expect(await summary.findByText(/暂无已记录的结束结果/)).toBeVisible()
  expect(region('失败明细').getByText(/暂无已记录的失败/)).toBeVisible()
  expect(summary.queryByText('0')).toBeNull()
  expect(metrics).toHaveBeenCalledOnce()
})

it('localizes unknown token counts and keeps failures without request IDs readable', async () => {
  outcomes.mockResolvedValueOnce({
    ...empty,
    failed: 1,
    unknown_usage: 1,
    failures: [{ ...failure, code: 'AI_INTERNAL_ERROR', request_id: null }],
  })
  showOperations()
  await screen.findByText('无请求 ID')
  await act(() => setLocale('en'))
  const usage = region('Model usage')
  expect(usage.getAllByText('Unknown')).toHaveLength(2)
  expect(usage.getByText('1 / 1')).toBeVisible()
  const details = region('Failure details')
  expect(details.getByText('No request ID')).toBeVisible()
  expect(details.queryByRole('link')).toBeNull()
  expect(details.getByText('Internal error')).toBeVisible()
  expect(details.getByText('AI_INTERNAL_ERROR')).toBeVisible()
  expect(button('Refresh chat outcomes')).toBeEnabled()
  expect(outcomes).toHaveBeenCalledOnce()
  expect(metrics).toHaveBeenCalledOnce()
})

it('retries the same cursor, deduplicates by run ID and resets all older pages after refresh', async () => {
  outcomes
    .mockResolvedValueOnce(daily)
    .mockRejectedValueOnce(new Error('invalid cursor'))
    .mockResolvedValueOnce({
      ...daily,
      incomplete: true,
      failures: [
        failure,
        { ...failure, run_id: 'b'.repeat(32), code: 'AI_STORAGE_UNAVAILABLE' },
        {
          ...failure,
          run_id: 'c'.repeat(32),
          code: 'AI_INVALID_REQUEST',
          request_id: null,
        },
        {
          ...failure,
          run_id: 'd'.repeat(32),
          code: 'AI_INTERNAL_ERROR',
          request_id: null,
        },
      ],
      next_cursor: null,
    })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(daily)
  showOperations()
  const more = await screen.findByRole('button', { name: '加载更多失败记录' })
  fireEvent.click(more)
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '若仍失败请刷新统计'
  )
  expect(screen.getByText('run-01')).toBeVisible()
  fireEvent.click(button('重试'))
  const details = region('失败明细')
  await details.findByText('4 / 4')
  expect(details.getAllByRole('listitem')).toHaveLength(4)
  expect(details.getAllByRole('link', { name: 'run-01' })).toHaveLength(2)
  expect(details.getAllByText('无请求 ID')).toHaveLength(2)
  expect(details.getByText('存储不可用')).toBeVisible()
  expect(details.getByText('请求无效')).toBeVisible()
  expect(details.getByText(/可能不完整/)).toBeVisible()
  expect(details.queryByRole('button')).toBeNull()
  expect(outcomes.mock.calls.map(([query]) => query)).toEqual([
    { limit: 20 },
    { limit: 20, cursor: 'first-cursor' },
    { limit: 20, cursor: 'first-cursor' },
  ])
  fireEvent.click(button('刷新聊天结果'))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '上次成功加载的数据'
  )
  expect(details.getAllByRole('listitem')).toHaveLength(4)
  expect(details.getByText(/显示上次成功加载的数据/)).toBeVisible()
  fireEvent.click(button(/重试加载普通聊天/))
  await details.findByText('1 / 4')
  expect(details.queryByText(/可能不完整/)).toBeNull()
  expect(details.getAllByRole('listitem')).toHaveLength(1)
  expect(button('加载更多失败记录')).toBeEnabled()
  expect(outcomes).toHaveBeenLastCalledWith(
    { limit: 20 },
    expect.any(AbortSignal)
  )
  expect(metrics).toHaveBeenCalledOnce()
})

it('can recover from an expired cursor by reloading the summary directly from the failure list', async () => {
  outcomes
    .mockResolvedValueOnce(daily)
    .mockRejectedValueOnce({ status: 400 })
    .mockResolvedValueOnce(empty)
  showOperations()
  fireEvent.click(
    await screen.findByRole('button', { name: '加载更多失败记录' })
  )
  await screen.findByRole('alert')
  fireEvent.click(region('失败明细').getByRole('button', { name: '刷新' }))
  expect(await screen.findByText(/暂无已记录的失败/)).toBeVisible()
  expect(screen.queryByText('run-01')).toBeNull()
  expect(metrics).toHaveBeenCalledOnce()
})

it('aborts pagination and ignores its late response when a refresh replaces the time window', async () => {
  let resolve!: (page: AiRunOutcomes) => void
  outcomes
    .mockResolvedValueOnce(daily)
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    .mockResolvedValueOnce(empty)
  showOperations()
  const more = await screen.findByRole('button', { name: '加载更多失败记录' })
  fireEvent.click(more)
  expect(more).toBeDisabled()
  const signal = outcomes.mock.calls[1][1]
  fireEvent.click(button('刷新聊天结果'))
  await screen.findByText(/暂无已记录的失败/)
  expect(signal.aborted).toBe(true)
  await act(async () => resolve(daily))
  expect(screen.queryByText('run-01')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('opens the matching audit logs with a prefilled exact request ID and resets the submitted filter', async () => {
  const requestId = 'req+42&event=example'
  outcomes.mockResolvedValueOnce({
    ...daily,
    failures: [{ ...failure, request_id: requestId }],
  })
  logs.mockResolvedValue({
    event_count: 1,
    max_file_bytes: 10000,
    retained_file_count: 2,
    events: [
      {
        id: 'entry-1',
        event_type: 'ai_run_failed',
        timestamp: failure.finished_at,
        severity: 'error',
        request_id: requestId,
      },
    ],
  })
  showOperations()
  const link = await screen.findByRole('link', { name: requestId })
  expect(link).toHaveAttribute(
    'href',
    '/manage/system/logs?request_id=req%2B42%26event%3Dexample'
  )
  fireEvent.click(link)
  expect(await screen.findByText('ai_run_failed')).toBeVisible()
  const field = screen.getByRole('textbox', { name: '请求 ID' })
  expect(field).toHaveValue(requestId)
  expect(logs).toHaveBeenCalledOnce()
  expect(logs).toHaveBeenCalledWith(
    expect.objectContaining({ limit: 100, requestId }),
    expect.any(AbortSignal)
  )
  fireEvent.click(button('重置'))
  await waitFor(() => expect(logs).toHaveBeenCalledTimes(2))
  expect(field).toHaveValue('')
  expect(logs.mock.calls[1][0]?.requestId).toBeUndefined()
  await act(() => setLocale('en'))
  await waitFor(() => expect(logs).toHaveBeenCalledTimes(3))
  expect(logs.mock.calls[2][0]?.requestId).toBeUndefined()
  expect(screen.getByRole('textbox', { name: 'Request ID' })).toHaveValue('')
})

it('follows the audit menu and browser back even when only the query changes', async () => {
  function Navigation() {
    const navigate = useNavigate()
    return (
      <>
        <Link to="/manage/system/logs">全部日志</Link>
        <button onClick={() => navigate(-1)}>后退</button>
      </>
    )
  }
  logs.mockResolvedValue({
    event_count: 0,
    events: [],
    max_file_bytes: 1024,
    retained_file_count: 1,
  })
  render(
    <MemoryRouter initialEntries={['/manage/system/logs?request_id=first']}>
      <Navigation />
      <ManageLogsDataPage />
    </MemoryRouter>
  )
  const field = () => screen.getByRole('textbox', { name: '请求 ID' })
  await screen.findByText('暂无数据')
  expect(field()).toHaveValue('first')
  fireEvent.change(field(), { target: { value: 'second' } })
  fireEvent.click(button('搜索'))
  await waitFor(() => expect(button('重置')).toBeEnabled())
  fireEvent.click(screen.getByRole('link', { name: '全部日志' }))
  await waitFor(() => expect(field()).toHaveValue(''))
  fireEvent.click(button('后退'))
  await waitFor(() => expect(field()).toHaveValue('second'))
  expect(logs.mock.calls.map(([query]) => query?.requestId)).toEqual([
    'first',
    'second',
    undefined,
    'second',
  ])
})

it('updates only request_id on search and removes it on reset, with one fetch per action', async () => {
  function Location() {
    return <output aria-label="查询参数">{useLocation().search}</output>
  }
  logs.mockResolvedValue({
    event_count: 0,
    events: [],
    max_file_bytes: 1024,
    retained_file_count: 1,
  })
  render(
    <MemoryRouter
      initialEntries={['/manage/system/logs?from=ai&request_id=previous']}
    >
      <Location />
      <ManageLogsDataPage />
    </MemoryRouter>
  )
  await screen.findByText('暂无数据')
  const url = screen.getByLabelText('查询参数')
  const field = screen.getByRole('textbox', { name: '请求 ID' })
  expect(field).toHaveValue('previous')
  fireEvent.change(field, { target: { value: 'next:id' } })
  expect(url).toHaveTextContent('?from=ai&request_id=previous')
  expect(logs).toHaveBeenCalledOnce()
  fireEvent.click(button('搜索'))
  await waitFor(() =>
    expect(url).toHaveTextContent('?from=ai&request_id=next%3Aid')
  )
  await waitFor(() => expect(button('重置')).toBeEnabled())
  fireEvent.click(button('重置'))
  await waitFor(() => expect(url.textContent).toBe('?from=ai'))
  await waitFor(() => expect(button('搜索')).toBeEnabled())
  expect(screen.getByRole('textbox', { name: '请求 ID' })).toHaveValue('')
  expect(logs.mock.calls.map(([query]) => query?.requestId)).toEqual([
    'previous',
    'next:id',
    undefined,
  ])
})
