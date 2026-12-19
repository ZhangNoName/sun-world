import { useEffect, useRef, useState } from 'react'

import { SunIcon } from '@sun-world/icons/react'
import {
  CheckboxField,
  FilePickerInput,
  FilePickerLabel,
} from '@sun-world/ui/form-controls'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { SwInput } from '@sun-world/ui/sw-input'
import { toast } from '@sun-world/ui/toast'

import { ToolboxBackLink } from '@/components/ToolboxBackLink'
import { TilePreview } from './TilePreview'
import {
  clampField,
  defaultConfig,
  exceedsImage,
  fields,
  fitGrid,
  remainingPixels,
  type TileConfig,
  type TileSource,
} from './tile-grid'
import { downloadTile, exportTiles, type Output } from './tile-export'
import '../toolbox.css'

const outputLabels = {
  split: 'PNG 切片 ZIP',
  json: '瓦片 JSON',
  all: '整图',
} as const
const sampleUrl = '/map-tiles.png'

export default function GameTilesPage() {
  const [config, setConfig] = useState(defaultConfig)
  const [editing, setEditing] = useState<{
    key: keyof TileConfig
    value: string
  } | null>(null)
  const [automatic, setAutomatic] = useState(true)
  const [source, setSource] = useState<TileSource | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const [outputs, setOutputs] = useState<Output[]>(['split'])
  const pending = useRef<HTMLImageElement | null>(null)
  const objectUrl = useRef('')
  const task = useRef<AbortController | null>(null)
  const busy = progress !== null
  const oversized = source && exceedsImage(config, source)
  const remaining = source && remainingPixels(config, source)
  const canExport =
    source &&
    outputs.length > 0 &&
    !busy &&
    (!oversized || outputs.every((key) => key === 'all'))

  function release() {
    pending.current = null
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
    objectUrl.current = ''
  }
  useEffect(
    () => () => {
      release()
      task.current?.abort()
    },
    []
  )

  function clear() {
    release()
    setSource(null)
    setReading(false)
    setError('')
    setAutomatic(true)
    setConfig(defaultConfig)
  }

  function load(file?: File) {
    if (busy) return
    if (
      file &&
      ![
        'image/png',
        'image/jpeg',
        'image/webp',
        'image/bmp',
        'image/avif',
      ].includes(file.type)
    ) {
      setError('请选择 PNG、JPEG、WebP、BMP 或 AVIF 图片。')
      return
    }
    if (file && file.size > 32 * 1024 * 1024) {
      setError('图片不能超过 32 MB。')
      return
    }
    release()
    setSource(null)
    setError('')
    setReading(true)
    const image = new Image()
    pending.current = image
    const url = file ? URL.createObjectURL(file) : sampleUrl
    if (file) objectUrl.current = url
    image.onerror = () => {
      if (pending.current !== image) return
      clear()
      setError('图片读取失败，请重新选择。')
    }
    image.onload = () => {
      if (pending.current !== image) return
      const width = image.naturalWidth
      const height = image.naturalHeight
      if (!width || !height || width * height > 33554432) {
        clear()
        setError('请使用不超过 3355 万像素的图片。')
        return
      }
      const next = {
        url,
        width,
        height,
        image,
        file,
        name: file?.name ?? 'map-tiles.png',
      }
      const settings = file
        ? config
        : { ...defaultConfig, width: 32, height: 32 }
      const auto = !file || automatic
      setConfig(
        auto
          ? fitGrid(
              {
                ...settings,
                width: Math.min(width, settings.width),
                height: Math.min(height, settings.height),
              },
              next
            )
          : settings
      )
      setAutomatic(auto)
      setSource(next)
      setReading(false)
    }
    image.src = url
  }

  function update(key: keyof TileConfig, value: string) {
    setEditing({ key, value })
    if (!value) return
    setError('')
    const next = { ...config, [key]: clampField(key, Number(value)) }
    const manual = key === 'row' || key === 'col'
    if (manual) setAutomatic(false)
    setConfig(!manual && automatic && source ? fitGrid(next, source) : next)
  }

  async function runExport(single?: { row: number; col: number }) {
    if (!source || task.current) return
    const controller = new AbortController()
    task.current = controller
    setProgress(0)
    setError('')
    try {
      if (single)
        await downloadTile(
          source,
          config,
          single.row,
          single.col,
          controller.signal
        )
      else
        await exportTiles(
          source,
          config,
          outputs,
          controller.signal,
          setProgress
        )
      if (!controller.signal.aborted) toast.success('已生成下载文件')
    } catch (reason) {
      if (!controller.signal.aborted)
        setError(
          reason instanceof Error ? reason.message : '导出失败，请重试。'
        )
    } finally {
      task.current = null
      setProgress(null)
    }
  }

  return (
    <main className="tiles-page">
      <header>
        <ToolboxBackLink />
        <h1>地图切图</h1>
        <p>按网格拆分地图或精灵图。图片只在当前浏览器处理。</p>
      </header>
      <div className="tile-panels">
        <section
          aria-label="瓦片预览"
          className="tile-view"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault()
            const file = event.dataTransfer.files[0]
            if (file) load(file)
          }}
        >
          <div className="tile-bar">
            {source ? (
              <div className="min-w-0 flex-1 text-xs">
                <span
                  className="block truncate font-semibold"
                  title={source.name}
                >
                  {source.name}
                </span>
                <span className="text-muted-foreground">
                  {source.width} × {source.height} px
                </span>
              </div>
            ) : (
              <h2>素材预览</h2>
            )}
            <FilePickerLabel
              className={
                source ? 'tile-picker' : 'tile-picker tile-picker-empty'
              }
            >
              <SunIcon name="upload" size={16} />
              {source ? '更换图片' : '选择图片'}
              <FilePickerInput
                aria-label="图片文件"
                accept="image/png,image/jpeg,image/webp,image/bmp,image/avif"
                className="sr-only"
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) load(file)
                  event.target.value = ''
                }}
              />
            </FilePickerLabel>
            {source && (
              <Button variant="ghost" size="sm" onClick={clear} disabled={busy}>
                清空
              </Button>
            )}
          </div>
          {!source && (
            <div className="tile-stage">
              {reading ? (
                <p role="status">正在读取图片…</p>
              ) : (
                <div className="tile-empty">
                  <img alt="" width="192" height="96" src={sampleUrl} />
                  <h2>拖入地图或精灵图</h2>
                  <p>PNG、JPEG、WebP、BMP、AVIF · 最大 32 MB</p>
                  <Button variant="outline" onClick={() => load()}>
                    试用示例地图
                  </Button>
                </div>
              )}
            </div>
          )}
          {source && (
            <TilePreview
              key={source.url}
              source={source}
              config={config}
              busy={busy}
              onDownload={(row, col) => void runExport({ row, col })}
            />
          )}
        </section>

        <aside className="tile-settings">
          <div className="tile-bar">
            <h2>切片设置</h2>
            <Button
              variant="secondary"
              size="sm"
              aria-pressed={automatic}
              disabled={busy || !source}
              onClick={() => {
                if (source) setConfig(fitGrid(config, source))
                setAutomatic(true)
              }}
            >
              {automatic && <SunIcon name="check" />}自动行列
            </Button>
          </div>
          <div className="tile-fields">
            {(Object.keys(fields) as (keyof TileConfig)[]).map((key) => {
              const [label, min, max] = fields[key]
              return (
                <SwInput
                  key={key}
                  label={label}
                  type="number"
                  min={min}
                  max={max}
                  inputSize="sm"
                  disabled={busy || reading}
                  value={
                    editing?.key === key ? editing.value : String(config[key])
                  }
                  onValueChange={(value) => update(key, value)}
                  onBlur={() => setEditing(null)}
                />
              )
            })}
          </div>
          <p>尺寸和间距单位为 px。预览间距仅用于显示。</p>
          {remaining &&
            !oversized &&
            (remaining.right > 0 || remaining.bottom > 0) && (
              <p>
                不含右侧 {remaining.right} px、底部 {remaining.bottom}{' '}
                px。每边最多 100 格。
              </p>
            )}
          <h2>导出内容</h2>
          <div className="tile-options">
            {(Object.keys(outputLabels) as Output[]).map((key) => (
              <CheckboxField
                key={key}
                label={outputLabels[key]}
                disabled={busy}
                checked={outputs.includes(key)}
                onCheckedChange={(checked) =>
                  setOutputs((current) =>
                    checked === true
                      ? [...current, key]
                      : current.filter((option) => option !== key)
                  )
                }
              />
            ))}
          </div>
          {outputs.length > 1 && <p>所选内容将合并为一个 ZIP 文件。</p>}
          {error && <p role="alert">{error}</p>}
          <Button
            onClick={() => void runExport()}
            disabled={!canExport}
            loading={busy}
          >
            {busy ? '正在导出…' : '导出'}
          </Button>
          {busy && (
            <Button variant="outline" onClick={() => task.current?.abort()}>
              取消导出{' '}
              {progress ? `(${progress}/${config.row * config.col})` : ''}
            </Button>
          )}
        </aside>
      </div>
    </main>
  )
}
