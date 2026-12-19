import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useBlocker, useNavigate, useSearchParams } from 'react-router'

import {
  isCanvasId,
  LocalCanvasProjects,
  SWEditor,
  type ToolName,
} from '@sun-world/editor'
import { SunIcon, type SunIconProps } from '@sun-world/icons/react'
import { DialogPanel } from '@sun-world/ui/compound-controls'
import { SwButton as Button } from '@sun-world/ui/sw-button'

import { ToolboxBackLink } from '@/components/ToolboxBackLink'
import { useEditorCanvas } from '../hooks/useEditorCanvas'
import { EditorCanvasLeft } from '../ui/EditorCanvasLeft'
import { EditorCanvasRight } from '../ui/EditorCanvasRight'
import { EditorFileDialog } from '../ui/EditorFileDialog'
import { ProjectDialog } from '../ui/ProjectDialog'
import { CanvasProjects, canvasPath, projectListPath } from './CanvasProjects'
import './editor-canvas.css'

const tools: Array<{
  name: ToolName
  label: string
  icon: SunIconProps['name']
}> = [
  { name: 'select', label: '选择', icon: 'arrow' },
  { name: 'drag', label: '拖动画布', icon: 'canvas' },
  { name: 'rect', label: '矩形', icon: 'square' },
]

const saveLabels = {
  idle: '',
  dirty: '未保存',
  saving: '保存中…',
  saved: '已保存',
  error: '未保存，请检查存储权限和剩余空间，或导出 JSON 备份。',
  conflict: '其他窗口已更改或删除此画布。另存副本可保留当前修改。',
}

export function EditorCanvasPage() {
  const [params] = useSearchParams()
  const id = params.get('doc') ?? 'default'
  const [attempt, setAttempt] = useState(0)
  if (params.get('view') === 'projects') return <CanvasProjects />
  if (!isCanvasId(id) || params.getAll('doc').length > 1) return <Unavailable />
  return (
    <CanvasDocument
      key={id + ':' + attempt}
      id={id}
      retry={() => setAttempt((n) => n + 1)}
    />
  )
}
export default EditorCanvasPage

function Unavailable({ retry }: { retry?: () => void }) {
  return (
    <main className="grid h-dvh place-content-center gap-4 p-6">
      <ToolboxBackLink />
      <h1>无法打开画布</h1>
      <p role="alert">
        {retry
          ? '本机未找到可用存档。请检查浏览器存储权限，或到项目列表核对文件。'
          : '画布链接无效，请从本机项目列表打开。'}
      </p>
      <div className="flex items-center gap-4">
        <Link to={projectListPath}>返回画布项目</Link>
        {retry && (
          <Button variant="outline" onClick={retry}>
            重新读取
          </Button>
        )}
      </div>
    </main>
  )
}

function CanvasDocument({ id, retry }: { id: string; retry: () => void }) {
  const navigate = useNavigate()
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const [repository] = useState(() => new LocalCanvasProjects())
  const create = useCallback(
    (containerElement: HTMLDivElement) =>
      new SWEditor({ containerElement, repository, documentId: id }),
    [id, repository]
  )
  const canvas = useEditorCanvas(host, create)
  const [copy, setCopy] = useState(false)
  const [inspecting, setInspecting] = useState(false)
  const [typing, setTyping] = useState(false)
  const { editor, saveStatus: status } = canvas
  const name = editor && repository.loadedName(id)
  const saving = status === 'saving'
  const failed = status === 'conflict' || status === 'error'
  const dirty = typing || failed || saving || status === 'dirty'
  const openedCopy = useRef('')
  // Only the navigation to a newly stored copy has already preserved this edit.
  const blocker = useBlocker(
    ({ nextLocation }) =>
      dirty &&
      nextLocation.pathname + nextLocation.search !== openedCopy.current
  )
  // A history navigation can open the dialog before the property field loses focus.
  useEffect(() => {
    if (
      blocker.state === 'blocked' &&
      document.activeElement instanceof HTMLInputElement
    )
      document.activeElement.blur()
  }, [blocker.state])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  if (canvas.loadFailed) return <Unavailable retry={retry} />
  const layers = (
    <EditorCanvasLeft
      nodes={canvas.nodes}
      selectedIds={canvas.selectedIds}
      onSelect={canvas.selectNode}
    />
  )
  const properties = (
    <EditorCanvasRight
      key={canvas.selectedId}
      zoom={canvas.zoom}
      selectedCount={canvas.selectedIds.length}
      name={canvas.selectedNode?.name}
      attrs={canvas.selectedAttrs}
      onUpdate={canvas.updateSelected}
      onTyping={setTyping}
      onSave={canvas.save}
    />
  )
  return (
    <main className="canvas-page">
      <header className="canvas-header">
        <ToolboxBackLink compact />
        <span aria-hidden="true" className="text-muted-foreground">
          /
        </span>
        <Link to={projectListPath} aria-label="返回画布项目">
          项目
        </Link>
        <h1 title={name || undefined}>{name || '读取中…'}</h1>
        {!failed && (
          <span role="status">{typing ? '未保存' : saveLabels[status]}</span>
        )}
        <DialogPanel
          title="图层与属性"
          open={inspecting}
          onOpenChange={(open) => {
            if (!open && document.activeElement instanceof HTMLInputElement)
              document.activeElement.blur()
            setInspecting(open)
          }}
          trigger={
            <Button
              className="canvas-inspect"
              size="sm"
              variant="outline"
              disabled={!editor}
            >
              面板
            </Button>
          }
          contentClassName="canvas-properties"
        >
          {inspecting && (
            <>
              {layers}
              {properties}
            </>
          )}
        </DialogPanel>
        <EditorFileDialog
          editor={editor}
          name={
            id === 'default' && name === '默认画布'
              ? undefined
              : name || undefined
          }
        />
        {status !== 'conflict' && (
          <Button
            aria-label="另存为副本"
            title="另存为副本"
            size="icon-sm"
            variant="ghost"
            disabled={!editor || saving}
            onClick={() => setCopy(true)}
          >
            <SunIcon name="copy" size="sm" />
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          aria-label={status === 'error' ? '重试保存' : '保存'}
          loading={saving}
          disabled={!editor || status === 'conflict'}
          onClick={() => void canvas.save()}
        >
          {status === 'error' ? '重试' : '保存'}
        </Button>
      </header>
      {layers}
      <div
        className="canvas-host"
        ref={setHost}
        aria-label="画布编辑区域"
        inert={!editor}
      />
      {properties}
      {failed && (
        <div role="alert" className="canvas-warning">
          {saveLabels[status]}
          {status === 'conflict' && (
            <Button size="sm" onClick={() => setCopy(true)}>
              另存为副本
            </Button>
          )}
        </div>
      )}
      <div
        className="canvas-toolbar"
        role="toolbar"
        aria-label="画布工具"
        inert={!editor}
      >
        <Button
          type="button"
          size="sm"
          variant="secondary"
          aria-label="撤销（Ctrl+Z）"
          disabled={!canvas.canUndo}
          onClick={canvas.undo}
        >
          撤销
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          aria-label="重做（Ctrl+Shift+Z）"
          disabled={!canvas.canRedo}
          onClick={canvas.redo}
        >
          重做
        </Button>
        {tools.map((tool) => (
          <Button
            type="button"
            key={tool.name}
            className={canvas.activeTool === tool.name ? 'is-active' : ''}
            aria-label={tool.label}
            title={tool.label}
            aria-pressed={canvas.activeTool === tool.name}
            onClick={() => canvas.selectTool(tool.name)}
          >
            <SunIcon name={tool.icon} size={20} />
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          variant="secondary"
          aria-label="前移一层"
          disabled={!editor?.canMoveSelection('forward')}
          onClick={() => editor?.moveSelection('forward')}
        >
          前移
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          aria-label="后移一层"
          disabled={!editor?.canMoveSelection('backward')}
          onClick={() => editor?.moveSelection('backward')}
        >
          后移
        </Button>
      </div>
      {copy && editor && (
        <ProjectDialog
          repository={repository}
          action={{
            kind: 'copy',
            name: name || '画布',
            snapshot: () => editor.exportSnapshot(),
          }}
          close={() => setCopy(false)}
          onComplete={(next) => {
            if (!next) return
            openedCopy.current = canvasPath(next)
            void navigate(openedCopy.current)
          }}
        />
      )}
      {blocker.state === 'blocked' && (
        <DialogPanel
          title="离开这份画布？"
          open
          onOpenChange={(open) => {
            if (!open && !saving) blocker.reset()
          }}
        >
          {failed ? (
            <p role="alert">{saveLabels[status]}</p>
          ) : (
            <p>{dirty ? '当前修改还未保存。' : '修改已保存。'}</p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => blocker.reset()}
            >
              继续编辑
            </Button>
            {dirty && (
              <Button
                variant="destructive"
                disabled={saving}
                onClick={() => blocker.proceed()}
              >
                放弃修改
              </Button>
            )}
            {status !== 'conflict' && (
              <Button
                loading={saving}
                onClick={async () => {
                  if (!dirty || (await canvas.persist())) blocker.proceed()
                }}
              >
                {dirty ? '保存并离开' : '离开'}
              </Button>
            )}
          </div>
        </DialogPanel>
      )}
    </main>
  )
}
