import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { downloadUrl } from '@/util/function'
import KeepPage from './keep'

vi.mock('@/util/function', () => ({ downloadUrl: vi.fn() }))

const now = Date.parse('2026-07-17T12:00:00Z')
const generate = () =>
  fireEvent.click(screen.getByRole('button', { name: '生成并下载 TCX' }))
const readTrack = async (blob: Blob) => {
  const xml = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsText(blob)
  })
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  expect(
    [...document.getElementsByTagName('Activity')[0].children].map(
      (child) => child.localName
    )
  ).toEqual(['Id', 'Lap', 'Notes'])
  return Array.from(
    document.getElementsByTagName('Time'),
    (time) => time.textContent
  )
}

describe('TCX activity time', () => {
  const files: Blob[] = []
  beforeEach(() => {
    files.length = 0
    vi.spyOn(Date, 'now').mockReturnValue(now)
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL(blob: Blob) {
          files.push(blob)
          return 'blob:track'
        }
        static revokeObjectURL = vi.fn()
      }
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('ends the default 30 minute activity at download time', async () => {
    render(<KeepPage />, { wrapper: MemoryRouter })
    generate()
    expect(downloadUrl).toHaveBeenCalledWith('blob:track', 'indoor_running.tcx')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:track')
    expect(await readTrack(files[0])).toEqual(
      Array.from({ length: 11 }, (_, index) =>
        new Date(now - (10 - index) * 180000).toISOString()
      )
    )
  })

  it('rejects future times then uses the chosen local time and duration', async () => {
    render(<KeepPage />, { wrapper: MemoryRouter })
    const endTime = screen.getByLabelText('活动结束时间')
    fireEvent.change(endTime, { target: { value: '2027-01-01T12:00' } })
    generate()
    expect(screen.getByRole('alert')).toHaveTextContent('不晚于当前时刻')
    expect(files).toHaveLength(0)

    const localEnd = '2025-03-01T12:30'
    fireEvent.change(endTime, { target: { value: localEnd } })
    fireEvent.change(screen.getByLabelText('时长（分钟）'), {
      target: { value: '15' },
    })
    expect(screen.queryByRole('alert')).toBeNull()
    generate()
    const times = await readTrack(files[0])
    expect(times[0]).toBe(
      new Date(Date.parse(localEnd) - 15 * 60000).toISOString()
    )
    expect(times.at(-1)).toBe(new Date(localEnd).toISOString())
  })
})
