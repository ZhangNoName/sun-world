import { useState, type KeyboardEvent } from 'react'
import { SunIcon } from '@sun-world/icons/react'
import { SwButton as Button } from '@sun-world/ui/sw-button'

import { useViewportWidth } from '@/shared/browser/viewport'
import {
  exceedsImage,
  tileOrigin,
  type TileConfig,
  type TileSource,
} from './tile-grid'

interface PreviewProps {
  source: TileSource
  config: TileConfig
  busy: boolean
  onDownload: (row: number, col: number) => void
}

export function TilePreview({
  source,
  config,
  busy,
  onDownload,
}: PreviewProps) {
  const viewport = useViewportWidth()
  const [zoomOverride, setZoom] = useState<number>()
  const sampleZoom = viewport < 460 ? 1 : viewport < 680 ? 2 : 3
  const zoom = zoomOverride ?? (source.file ? 1 : sampleZoom)
  const [selected, setSelected] = useState({ row: 0, col: 0 })
  const row = Math.min(selected.row, config.row - 1)
  const col = Math.min(selected.col, config.col - 1)
  const origin = tileOrigin(config, row, col)
  // Cap the number of mounted controls without changing export coordinates.
  const rowsPerPage = Math.max(1, Math.floor(600 / config.col))
  const start = Math.floor(row / rowsPerPage) * rowsPerPage
  const end = Math.min(config.row, start + rowsPerPage)
  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    let index = row * config.col + col
    switch (event.key) {
      case 'ArrowUp':
        index -= config.col
        break
      case 'ArrowDown':
        index += config.col
        break
      case 'ArrowLeft':
        index--
        break
      case 'ArrowRight':
        index++
        break
      default:
        return
    }
    event.preventDefault()
    if (index < 0 || index >= config.row * config.col) return
    const grid = event.currentTarget
    setSelected({
      row: Math.floor(index / config.col),
      col: index % config.col,
    })
    requestAnimationFrame(() =>
      grid.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus()
    )
  }
  if (exceedsImage(config, source))
    return (
      <div className="tile-stage">
        <p role="alert">切片范围超出源图，请减小瓦片尺寸、边距或行列数。</p>
      </div>
    )
  return (
    <>
      <div className="tile-bar">
        <span>
          {config.row * config.col} 块 · {config.width} × {config.height} px
        </span>
        <div className="tile-zoom">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="缩小"
            disabled={zoom === 1}
            onClick={() => setZoom(zoom - 1)}
          >
            <SunIcon name="minus" />
          </Button>
          {zoom * 100}%
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="放大"
            disabled={zoom === 8}
            onClick={() => setZoom(zoom + 1)}
          >
            <SunIcon name="plus" />
          </Button>
        </div>
      </div>
      <div className="tile-stage">
        <div
          className="tile-grid"
          style={{
            gap: config.gap,
            gridTemplateColumns: `repeat(${config.col}, ${config.width * zoom}px)`,
          }}
          onKeyDown={handleKey}
        >
          {Array.from({ length: (end - start) * config.col }, (_, index) => {
            const y = start + Math.floor(index / config.col)
            const x = index % config.col
            const { left, top } = tileOrigin(config, y, x)
            const active = row === y && col === x
            return (
              <Button
                key={`${y}-${x}`}
                aria-label={`第 ${y + 1} 行第 ${x + 1} 列`}
                aria-pressed={active}
                tabIndex={active ? 0 : -1}
                variant="ghost"
                className="tile-cell"
                onClick={() => setSelected({ row: y, col: x })}
                style={{
                  width: config.width * zoom,
                  height: config.height * zoom,
                  backgroundImage: `url("${source.url}")`,
                  backgroundSize: `${source.width * zoom}px ${source.height * zoom}px`,
                  backgroundPosition: `-${left * zoom}px -${top * zoom}px`,
                }}
              />
            )
          })}
        </div>
      </div>
      {config.row > rowsPerPage && (
        <div className="tile-bar">
          <Button
            size="sm"
            variant="outline"
            disabled={!start}
            onClick={() => setSelected({ row: start - rowsPerPage, col })}
          >
            上一页
          </Button>
          第 {start + 1}–{end} 行
          <Button
            size="sm"
            variant="outline"
            disabled={end === config.row}
            onClick={() => setSelected({ row: end, col })}
          >
            下一页
          </Button>
        </div>
      )}
      <div className="tile-bar">
        <span>
          第 {row + 1} 行第 {col + 1} 列 · X {origin.left} / Y {origin.top}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => onDownload(row, col)}
        >
          下载此块
        </Button>
      </div>
    </>
  )
}
