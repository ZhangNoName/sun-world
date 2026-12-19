import { downloadBlob, downloadUrl } from '@/util/function'
import { clampField, defaultConfig, fitGrid, tileLayout } from './tile-grid'
import { exportTiles, downloadTile } from './tile-export'

vi.mock('@/util/function', () => ({
  downloadBlob: vi.fn(),
  downloadUrl: vi.fn(),
}))

const source = {
  width: 37,
  height: 35,
  url: 'blob:image',
  image: new Image(),
  name: 'map.webp',
}
const config = {
  ...defaultConfig,
  row: 2,
  col: 2,
  offsetX: 3,
  offsetY: 1,
  sourceGap: 2,
  gap: 75,
}
const signal = new AbortController().signal

it('bounds config and measures from the first pixel through the last complete tile', () => {
  expect(clampField('row', 0)).toBe(1)
  expect(clampField('col', 101)).toBe(100)
  expect(clampField('width', -1)).toBe(1)
  expect(clampField('height', 9999)).toBe(4096)
  expect(clampField('gap', -1)).toBe(0)
  expect(fitGrid(config, source)).toEqual(config)
  expect(fitGrid(config, { ...source, height: 34 })).toEqual({
    ...config,
    row: 1,
  })
  expect(tileLayout(config).tiles).toEqual([
    [
      { left: 3, top: 1 },
      { left: 21, top: 1 },
    ],
    [
      { left: 3, top: 19 },
      { left: 21, top: 19 },
    ],
  ])
})

it('rejects an oversized crop before starting any output but preserves the original format for whole-only', async () => {
  const tooWide = { ...config, offsetX: 4 }
  await expect(
    exportTiles(source, tooWide, ['all', 'split', 'json'], signal, vi.fn())
  ).rejects.toThrow('切片范围超出源图')
  expect(downloadUrl).not.toHaveBeenCalled()
  expect(downloadBlob).not.toHaveBeenCalled()
  await exportTiles(source, tooWide, ['all'], signal, vi.fn())
  expect(downloadUrl).toHaveBeenCalledWith(source.url, source.name)
})
it('saves standalone JSON and stops cancelled exports', async () => {
  await exportTiles(source, config, ['json'], signal, vi.fn())
  expect(downloadBlob).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'application/json' }),
    'tiles.json'
  )
  await expect(
    exportTiles(source, config, ['split'], AbortSignal.abort(), vi.fn())
  ).rejects.toHaveProperty('name', 'AbortError')
})
it('crops a single tile from unscaled source coordinates', async () => {
  const drawImage = vi.fn(),
    clearRect = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
    clearRect,
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
    (callback) => callback(new Blob())
  )
  await downloadTile(source, config, 1, 1, signal)
  expect(drawImage).toHaveBeenCalledWith(
    source.image,
    21,
    19,
    16,
    16,
    0,
    0,
    16,
    16
  )
  expect(downloadBlob).toHaveBeenCalledWith(expect.any(Blob), '2_2.png')
})
