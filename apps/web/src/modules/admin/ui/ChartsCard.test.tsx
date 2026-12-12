import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { EChartsOption } from 'echarts'

import { ChartsCard } from './ChartsCard'

const init = vi.hoisted(() => vi.fn())
vi.mock('./echarts', () => ({ init }))

const chart = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() }
const observe = vi.fn()
const disconnect = vi.fn()
let notifyResize: () => void
const label = '请求耗时'
const initial: EChartsOption = { series: [{ type: 'bar', data: [10] }] }
const updated: EChartsOption = { series: [{ type: 'bar', data: [20, 30] }] }

beforeEach(() => {
  vi.resetAllMocks()
  init.mockReturnValue(chart)
  vi.stubGlobal(
    'ResizeObserver',
    class implements ResizeObserver {
      observe = observe
      unobserve = vi.fn()
      disconnect = disconnect

      constructor(callback: ResizeObserverCallback) {
        notifyResize = () => callback([], this)
      }
    }
  )
})

afterEach(() => vi.unstubAllGlobals())

function expectOptions(options: EChartsOption) {
  return waitFor(() => {
    expect(chart.setOption.mock.lastCall?.[0]).toEqual(options)
  })
}

it('updates and resizes the same chart, then disconnects and disposes on unmount', async () => {
  const { rerender, unmount } = render(
    <ChartsCard label={label} options={initial} />
  )
  await expectOptions(initial)
  const host = screen.getByRole('img', { name: label })
  expect(init).toHaveBeenCalledWith(host)
  expect(observe).toHaveBeenCalledWith(host)

  rerender(<ChartsCard label={label} options={updated} />)
  await expectOptions(updated)
  expect(init).toHaveBeenCalledOnce()
  expect(chart.dispose).not.toHaveBeenCalled()
  chart.resize.mockClear()
  act(() => notifyResize())
  await waitFor(() => expect(chart.resize).toHaveBeenCalledOnce())

  unmount()
  expect(disconnect).toHaveBeenCalledOnce()
  expect(chart.dispose).toHaveBeenCalledOnce()
  act(() => notifyResize())
  expect(chart.resize).toHaveBeenCalledOnce()
})

it('uses the latest options if they change while loading the chart module', async () => {
  const { rerender } = render(<ChartsCard label={label} options={initial} />)
  rerender(<ChartsCard label={label} options={updated} />)
  await expectOptions(updated)
  expect(init).toHaveBeenCalledOnce()
})

it('ignores the module resolving after the chart host unmounts', async () => {
  const { unmount } = render(<ChartsCard label={label} options={initial} />)
  unmount()
  await vi.dynamicImportSettled()
  expect(init).not.toHaveBeenCalled()
  expect(chart.setOption).not.toHaveBeenCalled()
})

it('shows an accessible retry after initialization fails and recovers in place', async () => {
  init.mockImplementationOnce(() => {
    throw new Error('private chart details')
  })
  const { unmount } = render(<ChartsCard label={label} options={initial} />)
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.queryByText(/private chart details/)).toBeNull()
  expect(chart.setOption).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '重试' }))

  await expectOptions(initial)
  expect(init).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByRole('img', { name: label })).toBeVisible()
  unmount()
  expect(chart.dispose).toHaveBeenCalledOnce()
})

it('disposes a broken chart and retries with the updated data', async () => {
  const { rerender } = render(<ChartsCard label={label} options={initial} />)
  await expectOptions(initial)
  chart.setOption.mockImplementationOnce(() => {
    throw new Error('update failed')
  })
  rerender(<ChartsCard label={label} options={updated} />)
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(disconnect).toHaveBeenCalledOnce()
  expect(chart.dispose).toHaveBeenCalledOnce()
  chart.setOption.mockClear()
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  await expectOptions(updated)
  expect(init).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('alert')).toBeNull()
})

it('defers chart initialization below the fold and uses the latest data when scrolled into view', async () => {
  let enter: () => void
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(fn: (entries: { isIntersecting: boolean }[]) => void) {
        enter = () => fn([{ isIntersecting: true }])
      }
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
  const { rerender } = render(<ChartsCard label={label} options={initial} />)
  rerender(<ChartsCard label={label} options={updated} />)
  await vi.dynamicImportSettled()
  expect(init).not.toHaveBeenCalled()
  act(() => enter())
  await expectOptions(updated)
  expect(init).toHaveBeenCalledOnce()
})
