export const defaultConfig = {
  row: 1,
  col: 1,
  width: 16,
  height: 16,
  sourceGap: 0,
  gap: 2,
  offsetX: 0,
  offsetY: 0,
}
export type TileConfig = typeof defaultConfig
export type Size = Pick<TileConfig, 'width' | 'height'>
export interface TileSource extends Size {
  url: string
  name: string
  image: HTMLImageElement
  file?: File
}
export const fields = {
  width: ['瓦片宽', 1, 4096],
  height: ['瓦片高', 1, 4096],
  row: ['行数', 1, 100],
  col: ['列数', 1, 100],
  offsetX: ['左边距', 0, 65535],
  offsetY: ['上边距', 0, 65535],
  sourceGap: ['源图间距', 0, 1024],
  gap: ['预览间距', 0, 100],
} as const

export function clampField(key: keyof TileConfig, value: number) {
  const [, min, max] = fields[key]
  return Math.min(max, Math.max(min, Math.trunc(value) || min))
}

export function fitGrid(config: TileConfig, size: Size): TileConfig {
  const { width, height, offsetX, offsetY, sourceGap } = config
  return {
    ...config,
    col: clampField(
      'col',
      (size.width - offsetX + sourceGap) / (width + sourceGap)
    ),
    row: clampField(
      'row',
      (size.height - offsetY + sourceGap) / (height + sourceGap)
    ),
  }
}

export function tileOrigin(config: TileConfig, row: number, col: number) {
  return {
    left: config.offsetX + col * (config.width + config.sourceGap),
    top: config.offsetY + row * (config.height + config.sourceGap),
  }
}

export function remainingPixels(config: TileConfig, size: Size) {
  const last = tileOrigin(config, config.row - 1, config.col - 1)
  return {
    right: size.width - last.left - config.width,
    bottom: size.height - last.top - config.height,
  }
}

export function exceedsImage(config: TileConfig, size: Size) {
  const { right, bottom } = remainingPixels(config, size)
  return right < 0 || bottom < 0
}

export function tileLayout(config: TileConfig) {
  return {
    version: 1,
    config,
    tiles: Array.from({ length: config.row }, (_, row) =>
      Array.from({ length: config.col }, (_, col) =>
        tileOrigin(config, row, col)
      )
    ),
  }
}
