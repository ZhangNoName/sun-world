import { useRef, useState } from 'react'

import {
  CanvasConflictError,
  type CanvasProject,
  type EditorDocumentSnapshotV1,
  type LocalCanvasProjects,
} from '@sun-world/editor'
import { DialogPanel } from '@sun-world/ui/compound-controls'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { SwInput } from '@sun-world/ui/sw-input'

import { downloadUrl } from '@/util/function'

export type ProjectAction =
  | { kind: 'create' }
  | { kind: 'copy'; name: string; snapshot: () => EditorDocumentSnapshotV1 }
  | { kind: 'rename' | 'delete'; project: CanvasProject }

const titles = {
  create: '新建画布',
  copy: '另存为副本',
  rename: '重命名画布',
  delete: '删除画布',
}
const labels = {
  create: '创建并打开',
  copy: '保存并打开',
  rename: '保存名称',
  delete: '确认删除',
}

export function ProjectDialog({
  action,
  repository,
  close,
  onComplete,
}: {
  action: ProjectAction
  repository: LocalCanvasProjects
  close: () => void
  onComplete: (openedId?: string) => void
}) {
  const [name, setName] = useState(() => {
    if (action.kind === 'copy')
      return Array.from(action.name).slice(0, 55).join('') + ' 副本'
    if (action.kind === 'rename') return action.project.name
    return ''
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [backup, setBackup] = useState(false)
  const pending = useRef(false)
  const deleting = action.kind === 'delete'
  const damaged = deleting && action.project.damaged

  function downloadOriginal() {
    if (!deleting) return
    try {
      const raw = repository.readRaw(action.project.id)
      if (raw === null) throw new Error()
      const url = URL.createObjectURL(
        new Blob([raw], { type: 'application/octet-stream' })
      )
      try {
        downloadUrl(url, 'canvas-' + action.project.id + '.txt')
        setBackup(true)
        setError('')
      } finally {
        URL.revokeObjectURL(url)
      }
    } catch {
      setError('原始数据读取失败，请返回项目列表重试。')
    }
  }

  async function submit() {
    if (pending.current || (damaged && !backup)) return
    if (!deleting && (!name.trim() || Array.from(name.trim()).length > 60)) {
      setError('请输入 1 到 60 个字符的画布名称。')
      return
    }
    pending.current = true
    setBusy(true)
    setError('')
    try {
      if (deleting) await repository.remove(action.project)
      else if (action.kind === 'rename')
        await repository.rename(action.project, name.trim())
      else {
        const project = await repository.create(
          name.trim(),
          action.kind === 'copy' ? action.snapshot() : undefined
        )
        onComplete(project.id)
        return
      }
      onComplete()
    } catch (reason) {
      setError(
        reason instanceof CanvasConflictError
          ? '这份画布已在其他窗口更改，请返回列表核对后再操作。'
          : '操作失败，请检查浏览器存储权限和剩余空间后重试。'
      )
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <DialogPanel
      title={titles[action.kind]}
      open
      onOpenChange={(open) => {
        if (!open && !pending.current) close()
      }}
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        {deleting ? (
          <>
            <p className="break-all">
              将删除本机的「{action.project.name}」及其图层，删除后无法撤销。
            </p>
            {damaged && (
              <>
                <p>
                  这份画布无法读取。请先下载原始数据，确认已保留备份后再删除。
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={downloadOriginal}
                >
                  下载原始数据
                </Button>
              </>
            )}
          </>
        ) : (
          <SwInput
            label="画布名称"
            value={name}
            autoFocus
            onFocus={(event) => event.target.select()}
            onValueChange={(value) => {
              setName(value)
              setError('')
            }}
            disabled={busy}
            description={
              action.kind === 'copy'
                ? '当前内容将保存为独立画布，原存档保持不变。'
                : '最多 60 个字符。'
            }
          />
        )}
        {error && <p role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={close}
            disabled={busy}
          >
            取消
          </Button>
          <Button
            type="submit"
            variant={deleting ? 'destructive' : 'default'}
            loading={busy}
            disabled={Boolean(damaged && !backup)}
          >
            {labels[action.kind]}
          </Button>
        </div>
      </form>
    </DialogPanel>
  )
}
