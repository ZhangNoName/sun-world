import { useState } from 'react'
import {
  parseEditorSnapshot,
  type EditorDocumentSnapshotV1,
} from '@sun-world/editor'
import { DialogPanel } from '@sun-world/ui/compound-controls'
import { FilePickerInput, FilePickerLabel } from '@sun-world/ui/form-controls'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { downloadUrl } from '@/util/function'
import type { EditorCanvasAdapter } from '../hooks/useEditorCanvas'

export function EditorFileDialog({
  editor,
  name,
}: {
  name?: string
  editor: EditorCanvasAdapter | null
}) {
  const [open, setOpen] = useState(false)
  return (
    <DialogPanel
      title="画布文件"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button type="button" variant="secondary" size="sm" disabled={!editor}>
          文件
        </Button>
      }
    >
      {open && editor ? (
        <FileActions name={name} editor={editor} close={() => setOpen(false)} />
      ) : null}
    </DialogPanel>
  )
}

function FileActions({
  editor,
  name,
  close,
}: {
  editor: EditorCanvasAdapter
  name?: string
  close: () => void
}) {
  const [pending, setPending] = useState<{
    name: string
    snapshot: EditorDocumentSnapshotV1
  } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function download(type: 'json' | 'png') {
    setError('')
    setBusy(true)
    try {
      const blob =
        type === 'json'
          ? new Blob([JSON.stringify(editor.exportSnapshot())], {
              type: 'application/json',
            })
          : await editor.exportPng()
      const url = URL.createObjectURL(blob)
      try {
        downloadUrl(
          url,
          (name || 'canvas').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') + '.' + type
        )
      } finally {
        URL.revokeObjectURL(url)
      }
    } catch (cause) {
      if (cause instanceof RangeError)
        setError('图片尺寸过大，请缩小图层范围或导出 JSON。')
      else if (cause instanceof Error && cause.message === 'empty')
        setError('请先创建可见的图层。')
      else setError('导出失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  async function read(file: File) {
    setError('')
    if (file.size > 8 * 1024 * 1024) {
      setError('请选择不超过 8 MB 的画布文件。')
      return
    }
    setBusy(true)
    try {
      const snapshot = parseEditorSnapshot(JSON.parse(await file.text()))
      if (!snapshot) setError('文件版本或图层数据无效，原画布已保留。')
      else setPending({ name: file.name, snapshot })
    } catch {
      setError('无法读取文件，请选择有效的画布 JSON。')
    } finally {
      setBusy(false)
    }
  }

  function replace(snapshot: EditorDocumentSnapshotV1) {
    if (editor.importSnapshot(snapshot)) close()
    else {
      setPending(null)
      setError('导入失败，原画布已保留。')
    }
  }

  if (pending)
    return (
      <>
        <p className="break-all">
          用「{pending.name}」中的 {pending.snapshot.children.length}{' '}
          个顶层图层覆盖当前画布？
        </p>
        <p>导入后可以撤销。点击保存后才会更新本地存档。</p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setPending(null)}>
            取消
          </Button>
          <Button
            variant="destructive"
            onClick={() => replace(pending.snapshot)}
          >
            确认覆盖
          </Button>
        </div>
      </>
    )
  return (
    <>
      <p>JSON 保留图层，可继续编辑。PNG 仅包含可见内容。</p>
      <div className="flex gap-2">
        <Button onClick={() => void download('json')} disabled={busy}>
          导出 JSON
        </Button>
        <Button
          onClick={() => void download('png')}
          disabled={busy}
          variant="outline"
        >
          导出 PNG
        </Button>
      </div>
      <FilePickerLabel htmlFor="canvas-import">导入画布 JSON</FilePickerLabel>
      <FilePickerInput
        id="canvas-import"
        accept=".json,application/json"
        disabled={busy}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void read(file)
        }}
      />
      {busy ? <p role="status">正在处理文件…</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </>
  )
}
