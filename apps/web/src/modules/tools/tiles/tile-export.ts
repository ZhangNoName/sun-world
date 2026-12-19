import { downloadBlob, downloadUrl } from '@/util/function'
import {
  exceedsImage,
  tileLayout,
  tileOrigin,
  type TileConfig,
  type TileSource,
} from './tile-grid'

export type Output = 'split' | 'all' | 'json'

function createCropper(source: TileSource, config: TileConfig) {
  const { width, height } = config
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器无法创建画布')
  return (row: number, col: number) => {
    const { left, top } = tileOrigin(config, row, col)
    // Transparent pixels must not retain any color from the previous tile.
    context.clearRect(0, 0, width, height)
    context.drawImage(
      source.image,
      left,
      top,
      width,
      height,
      0,
      0,
      width,
      height
    )
    return new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => {
        if (blob) resolve(blob)
        else reject(new Error('PNG 切片生成失败'))
      }, 'image/png')
    )
  }
}

function tileName(row: number, col: number) {
  return `${row + 1}_${col + 1}.png`
}

export async function downloadTile(
  source: TileSource,
  config: TileConfig,
  row: number,
  col: number,
  signal: AbortSignal
) {
  if (
    exceedsImage(config, source) ||
    row < 0 ||
    col < 0 ||
    row >= config.row ||
    col >= config.col
  )
    throw new Error('切片范围超出源图')
  const blob = await createCropper(source, config)(row, col)
  signal.throwIfAborted()
  downloadBlob(blob, tileName(row, col))
}

export async function exportTiles(
  source: TileSource,
  config: TileConfig,
  outputs: Output[],
  signal: AbortSignal,
  onProgress: (count: number) => void
) {
  signal.throwIfAborted()
  if (!outputs.length) throw new Error('请选择导出内容')
  if (outputs.length === 1 && outputs[0] === 'all')
    return downloadUrl(source.url, source.name)
  if (exceedsImage(config, source))
    throw new Error('切片范围超出源图，请调整网格。')
  const json = outputs.includes('json')
    ? JSON.stringify(tileLayout(config), null, 2)
    : undefined
  if (json && outputs.length === 1)
    return downloadBlob(
      new Blob([json], { type: 'application/json' }),
      'tiles.json'
    )

  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  if (json) zip.file('tiles.json', json)
  if (outputs.includes('all')) {
    let original: Blob | undefined = source.file
    if (!original) {
      const response = await fetch(source.url, { signal })
      if (!response.ok) throw new Error('示例图片读取失败')
      original = await response.blob()
    }
    zip.file('source/' + source.name.replace(/[/\\]/g, '_'), original)
  }
  if (outputs.includes('split')) {
    const crop = createCropper(source, config)
    let count = 0
    for (let row = 0; row < config.row; row++) {
      for (let col = 0; col < config.col; col++) {
        signal.throwIfAborted()
        zip.file(tileName(row, col), await crop(row, col))
        count++
        if (count % 20 === 0 || count === config.row * config.col)
          onProgress(count)
      }
    }
  }
  signal.throwIfAborted()
  const blob = await zip.generateAsync({ type: 'blob' })
  signal.throwIfAborted()
  downloadBlob(blob, 'tiles.zip')
}
