import { StrictMode } from 'react'
import { act, renderHook } from '@testing-library/react'
import { recordBlogView } from '../api'
import { useArticleView } from './useArticleView'

vi.mock('../api')
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('counts only foreground reads once, tolerates failed events and cancels brief visits', async () => {
  vi.useFakeTimers()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.mocked(recordBlogView).mockRejectedValueOnce(new Error('offline'))
  const { rerender, unmount } = renderHook(useArticleView, {
    initialProps: 1,
    wrapper: StrictMode,
  })
  rerender(2)
  await act(() => vi.advanceTimersByTimeAsync(2000))
  rerender(1)
  hidden.mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  await act(() => vi.advanceTimersByTimeAsync(3000))
  expect(recordBlogView).toHaveBeenCalledTimes(1)
  hidden.mockReturnValue(false)
  rerender(2)
  await act(() => vi.advanceTimersByTimeAsync(2000))
  rerender(0)
  rerender(2)
  await act(() => vi.advanceTimersByTimeAsync(2000))
  expect(vi.mocked(recordBlogView).mock.calls).toEqual([[2], [2]])
  unmount()
})
