import {
  CheckboxField,
  FilePickerInput,
  FilePickerLabel,
} from '@sun-world/ui/form-controls'
import { SwInput } from '@sun-world/ui/sw-input'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { toast } from '@sun-world/ui/toast'
import { downloadUrl, saveTilesAsZip, saveTilesJson } from '@/util/function'
import './tiles.css'

export interface TileConfig {
  row: number
  col: number
  width: number
  height: number
  gap: number
  sourceGap?: number
}
export interface TileItem {
  left: number
  top: number
  image: string
}
export interface TileExportContext {
  imageUrl: string
  imageSize: { width: number; height: number }
  tiles: TileItem[][]
  config: TileConfig
}
export interface TileExporters {
  whole: (context: TileExportContext) => void | Promise<void>
  split: (context: TileExportContext) => void | Promise<void>
  json: (context: TileExportContext) => void | Promise<void>
}
const defaultConfig: Required<TileConfig> = {
  row: 20,
  col: 20,
  width: 16,
  height: 16,
  gap: 1,
  sourceGap: 0,
}

export function clampTileConfig(config: TileConfig): Required<TileConfig> {
  const clamp = (value: number, min: number, max: number) =>
    Math.min(max, Math.max(min, Math.trunc(value) || min))
  return {
    row: clamp(config.row, 1, 100),
    col: clamp(config.col, 1, 100),
    width: clamp(config.width, 10, 100),
    height: clamp(config.height, 10, 100),
    gap: clamp(config.gap, 0, 100),
    sourceGap: clamp(config.sourceGap ?? 0, 0, 100),
  }
}

export function createTiles(image: string, config: TileConfig): TileItem[][] {
  return Array.from({ length: config.row }, (_, row) =>
    Array.from({ length: config.col }, (_, col) => ({
      left: col * (config.width + (config.sourceGap ?? 0)),
      top: row * (config.height + (config.sourceGap ?? 0)),
      image,
    }))
  )
}

function sourceBounds({ row, col, width, height, sourceGap = 0 }: TileConfig) {
  return {
    width: col * width + (col - 1) * sourceGap,
    height: row * height + (row - 1) * sourceGap,
  }
}

function exceedsImage(
  config: TileConfig,
  image: TileExportContext['imageSize']
) {
  const bounds = sourceBounds(config)
  return bounds.width > image.width || bounds.height > image.height
}

const defaultExporters: TileExporters = {
  whole: ({ imageUrl }) => downloadUrl(imageUrl, 'tiles-source.png'),
  split: ({ tiles, config }) =>
    saveTilesAsZip(tiles, 'tiles.zip', {
      width: config.width,
      height: config.height,
    }),
  json: ({ config, tiles }) =>
    saveTilesJson({
      version: 1,
      config,
      tiles: tiles.map((row) => row.map(({ left, top }) => ({ left, top }))),
    }),
}

export async function exportTileSelection(
  options: string[],
  context: TileExportContext,
  exporters: TileExporters = defaultExporters
) {
  if (!context.imageUrl) throw new Error('请先选择图片')
  if (
    (options.includes('split') || options.includes('json')) &&
    exceedsImage(context.config, context.imageSize)
  )
    throw new Error('切片范围超出源图，请调整网格。')
  if (options.includes('all')) await exporters.whole(context)
  if (options.includes('split')) await exporters.split(context)
  if (options.includes('json')) await exporters.json(context)
}

const TileRow = memo(function TileRow({
  row,
  tiles,
  config,
  selected,
  onSelect,
}: {
  row: number
  tiles: TileItem[]
  config: TileConfig
  selected: number
  onSelect: (position: { row: number; col: number }) => void
}) {
  return (
    <div className="tile-row" style={{ gap: config.gap }}>
      {tiles.map((tile, col) => (
        <Button
          type="button"
          className={selected === col ? 'tile-item is-selected' : 'tile-item'}
          aria-pressed={selected === col}
          aria-label={`第 ${row + 1} 行第 ${col + 1} 列`}
          key={col}
          title={`${row}-${col}`}
          onClick={() => onSelect({ row, col })}
          style={{
            width: config.width,
            height: config.height,
            backgroundImage: `url(${tile.image})`,
            backgroundPosition: `-${tile.left}px -${tile.top}px`,
          }}
        />
      ))}
    </div>
  )
})

export function GameTilesPage() {
  const [config, setConfig] = useState(defaultConfig)
  const [editing, setEditing] = useState<{
    key: keyof TileConfig
    value: string
  } | null>(null)
  const [image, setImage] = useState<{
    url: string
    name: string
    width: number
    height: number
  } | null>(null)
  const [readState, setReadState] = useState<'idle' | 'loading' | 'error'>(
    'idle'
  )
  const [exporting, setExporting] = useState(false)
  const [selected, setSelected] = useState({ row: 0, col: 0 })
  const [exports, setExports] = useState(['split'])
  const objectUrl = useRef('')
  const bounds = sourceBounds(config)
  const oversized = image && exceedsImage(config, image)
  const canExport =
    image &&
    exports.length &&
    !exporting &&
    (!oversized || exports.every((item) => item === 'all'))
  const tiles = useMemo(
    () => (image && !oversized ? createTiles(image.url, config) : []),
    [config, image, oversized]
  )
  const currentRow = Math.min(config.row - 1, selected.row)
  const currentCol = Math.min(config.col - 1, selected.col)
  useEffect(
    () => () => {
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
      objectUrl.current = ''
    },
    []
  )
  const update = (key: keyof TileConfig, value: string) => {
    setEditing({ key, value })
    setConfig((current) =>
      clampTileConfig({ ...current, [key]: Number(value) })
    )
  }
  const clear = () => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
    objectUrl.current = ''
    setImage(null)
    setReadState('idle')
    setSelected({ row: 0, col: 0 })
  }
  const chooseFile = (file?: File) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast.error('请选择图片文件')
      return
    }
    clear()
    const url = URL.createObjectURL(file)
    objectUrl.current = url
    setReadState('loading')
    const source = new Image()
    source.onerror = () => {
      if (objectUrl.current !== url) return
      clear()
      setReadState('error')
    }
    source.onload = () => {
      if (objectUrl.current !== url) return
      setImage({
        url,
        name: file.name,
        width: source.naturalWidth,
        height: source.naturalHeight,
      })
      setReadState('idle')
    }
    source.src = url
  }
  const toggleExport = (name: string, checked: boolean) =>
    setExports((current) =>
      checked
        ? [...new Set([...current, name])]
        : current.filter((item) => item !== name)
    )
  const runExport = async () => {
    if (!canExport || !image) return
    setExporting(true)
    try {
      await exportTileSelection(exports, {
        imageUrl: image.url,
        imageSize: image,
        tiles,
        config,
      })
      toast.success('导出任务已完成')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '导出失败')
    } finally {
      setExporting(false)
    }
  }
  return (
    <main className="tiles-page">
      <section
        className="tiles-preview"
        style={{ gap: config.gap }}
        aria-label="瓦片预览"
      >
        {readState === 'loading' ? <p role="status">正在读取图片…</p> : null}
        {readState === 'error' ? (
          <p role="alert">图片读取失败，请重新选择。</p>
        ) : null}
        {!image && readState === 'idle' ? <p>选择图片后预览瓦片。</p> : null}
        {oversized ? (
          <p role="alert">切片范围超出源图，请调整网格或源图间距。</p>
        ) : null}
        {tiles.map((row, rowIndex) => (
          <TileRow
            key={rowIndex}
            row={rowIndex}
            tiles={row}
            config={config}
            selected={rowIndex === currentRow ? currentCol : -1}
            onSelect={setSelected}
          />
        ))}
      </section>
      <aside className="tiles-config">
        <header>
          <h1>游戏瓦片切片</h1>
          <p>导入图片，配置网格后导出原图、PNG 切片或 JSON。</p>
        </header>
        <FilePickerLabel className="file-picker">
          {image ? '更换图片' : '选择图片文件'}
          {image ? (
            <span className="truncate" title={image.name}>
              {image.name}
            </span>
          ) : null}
          <FilePickerInput
            aria-label="图片文件"
            className="sr-only"
            type="file"
            accept="image/*"
            disabled={exporting}
            onChange={(event) => {
              chooseFile(event.target.files?.[0])
              event.target.value = ''
            }}
          />
        </FilePickerLabel>
        <div className="config-grid">
          {(['row', 'col', 'width', 'height', 'sourceGap', 'gap'] as const).map(
            (key) => (
              <SwInput
                key={key}
                label={
                  {
                    row: '行数',
                    col: '列数',
                    width: '瓦片宽',
                    height: '瓦片高',
                    sourceGap: '源图间距',
                    gap: '预览间距',
                  }[key]
                }
                type="number"
                value={
                  editing?.key === key ? editing.value : String(config[key])
                }
                onValueChange={(value) => update(key, value)}
                onBlur={() => setEditing(null)}
                disabled={exporting}
              />
            )
          )}
        </div>
        <p>
          {image ? `源图 ${image.width} × ${image.height} px · ` : ''}
          切片范围 {bounds.width} × {bounds.height} px
          {tiles.length
            ? ` · 当前第 ${currentRow + 1} 行第 ${currentCol + 1} 列`
            : ''}
        </p>
        <div className="export-options">
          <CheckboxField
            label="整图"
            disabled={exporting}
            checked={exports.includes('all')}
            onCheckedChange={(value) => toggleExport('all', value === true)}
          />
          <CheckboxField
            label="PNG 切片 ZIP"
            disabled={exporting}
            checked={exports.includes('split')}
            onCheckedChange={(value) => toggleExport('split', value === true)}
          />
          <CheckboxField
            label="瓦片 JSON"
            disabled={exporting}
            checked={exports.includes('json')}
            onCheckedChange={(value) => toggleExport('json', value === true)}
          />
        </div>
        <div className="tile-actions">
          <Button
            onClick={() => void runExport()}
            loading={exporting}
            disabled={!canExport}
          >
            {exporting ? '导出中…' : '导出'}
          </Button>
          <Button variant="destructive" onClick={clear} disabled={exporting}>
            清空
          </Button>
        </div>
      </aside>
    </main>
  )
}
export default GameTilesPage
