import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CanvasConflictError,
  SWEditor,
  type HistoryState,
  type NodeInfo,
  type ToolName,
} from '@sun-world/editor'

export interface EditorElementPatch {
  x?: number
  y?: number
  width?: number
  height?: number
  rotation?: number
  name?: string
  visible?: boolean
  locked?: boolean
}
export interface EditorCanvasAdapter extends Pick<
  SWEditor,
  | 'moveSelection'
  | 'canMoveSelection'
  | 'exportSnapshot'
  | 'importSnapshot'
  | 'exportPng'
> {
  readonly ready?: Promise<void>
  readonly zoom: number
  setTool(name: ToolName): void
  getActiveToolName(): ToolName | null
  toolChanged(listener: () => void): void | (() => void)
  onZoomChange(listener: (zoom: number) => void): void | (() => void)
  elementTreeChanged(listener: (nodes: NodeInfo[]) => void): void | (() => void)
  elementManagerChanged(listener: () => void): void | (() => void)
  historyChanged(listener: (state: HistoryState) => void): void | (() => void)
  selectionChanged(
    listener: (ids: readonly string[]) => void
  ): void | (() => void)
  undo(): boolean
  redo(): boolean
  selectElement(
    id: string,
    modifiers?: { additive?: boolean; toggle?: boolean }
  ): void
  getElementPanelAttrs?(id: string): EditorElementPatch | null
  updateElement(id: string, patch: EditorElementPatch): void
  registerKeyHandler?(id: string, action: () => void): void
  save(): void | Promise<void>
  destroy(): void
}
export type EditorFactory = (host: HTMLDivElement) => EditorCanvasAdapter
const createEditor: EditorFactory = (host) =>
  new SWEditor({ containerElement: host })

export function useEditorCanvas(
  host: HTMLDivElement | null,
  factory: EditorFactory = createEditor
) {
  const [editor, setEditor] = useState<EditorCanvasAdapter | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [activeTool, setActiveTool] = useState<ToolName | null>(null)
  const [zoom, setZoom] = useState(1)
  const [nodes, setNodes] = useState<NodeInfo[]>([])
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([])
  const selectedId = selectedIds.length === 1 ? selectedIds[0] : null
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [saveStatus, setSaveStatus] = useState<
    'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict'
  >('idle')
  const saveRef = useRef<(() => Promise<boolean>) | null>(null)
  const selectedIdRef = useRef<string | null>(null)
  const [selectedAttrs, setSelectedAttrs] = useState<EditorElementPatch | null>(
    null
  )

  useEffect(() => {
    if (!host) return
    let instance: EditorCanvasAdapter
    setLoadFailed(false)
    try {
      instance = factory(host)
    } catch {
      setLoadFailed(true)
      return
    }
    setNodes([])
    setCanUndo(false)
    setCanRedo(false)
    setActiveTool(instance.getActiveToolName())
    setZoom(instance.zoom)
    setSaveStatus('idle')
    let active = true
    let ready = !instance.ready
    if (instance.ready) {
      void instance.ready.then(
        () => {
          if (!active) return
          ready = true
          setEditor(instance)
        },
        () => {
          if (active) setLoadFailed(true)
        }
      )
    } else setEditor(instance)
    let saving = false
    let revision = 0
    const saveDocument = async () => {
      if (!active || !ready || saving) return false
      saving = true
      const snapshot = revision
      setSaveStatus('saving')
      try {
        await instance.save()
        const current = active && snapshot === revision
        if (active) setSaveStatus(current ? 'saved' : 'dirty')
        return current
      } catch (error) {
        if (active)
          setSaveStatus(
            error instanceof CanvasConflictError ? 'conflict' : 'error'
          )
        return false
      } finally {
        saving = false
      }
    }
    saveRef.current = saveDocument
    instance.registerKeyHandler?.('save', () => void saveDocument())
    const refreshSelection = () => {
      const id = selectedIdRef.current
      setSelectedAttrs(
        id ? (instance.getElementPanelAttrs?.(id) ?? null) : null
      )
    }
    const cleanups = [
      instance.toolChanged(() => setActiveTool(instance.getActiveToolName())),
      instance.onZoomChange(setZoom),
      instance.elementTreeChanged(setNodes),
      instance.elementManagerChanged(refreshSelection),
      instance.historyChanged((state) => {
        setCanUndo(state.canUndo)
        setCanRedo(state.canRedo)
        if (state.canUndo || state.canRedo) {
          ++revision
          setSaveStatus((status) =>
            status === 'saving' || status === 'error' || status === 'conflict'
              ? status
              : 'dirty'
          )
        }
      }),
      instance.selectionChanged((ids) => {
        selectedIdRef.current = ids.length === 1 ? ids[0] : null
        setSelectedIds([...ids])
        refreshSelection()
      }),
    ]
    return () => {
      active = false
      saveRef.current = null
      selectedIdRef.current = null
      cleanups.forEach((cleanup) => cleanup?.())
      instance.destroy()
      setEditor(null)
      setSelectedIds([])
      setSelectedAttrs(null)
    }
  }, [factory, host])

  const selectTool = useCallback(
    (tool: ToolName) => editor?.setTool(tool),
    [editor]
  )
  const selectNode = useCallback(
    (id: string, modifiers?: { additive?: boolean; toggle?: boolean }) => {
      editor?.selectElement(id, modifiers)
    },
    [editor]
  )
  const updateSelected = useCallback(
    (patch: EditorElementPatch) => {
      if (!editor || !selectedId || selectedId !== selectedIdRef.current) return
      editor.updateElement(selectedId, patch)
    },
    [editor, selectedId]
  )
  const selectedNode = useMemo(
    () => findNode(nodes, selectedId),
    [nodes, selectedId]
  )
  const persist = useCallback(
    async () => (await saveRef.current?.()) ?? false,
    []
  )
  const save = useCallback(async () => {
    await persist()
  }, [persist])

  return {
    editor,
    loadFailed,
    persist,
    activeTool,
    zoom,
    nodes,
    selectedId,
    selectedIds,
    selectedNode,
    selectedAttrs,
    selectTool,
    selectNode,
    updateSelected,
    canUndo,
    canRedo,
    undo: () => editor?.undo(),
    redo: () => editor?.redo(),
    saveStatus,
    save,
  }
}

function findNode(nodes: NodeInfo[], id: string | null): NodeInfo | null {
  if (!id) return null
  for (const node of nodes) {
    if (node.id === id) return node
    const child = findNode(node.children, id)
    if (child) return child
  }
  return null
}
