import { act, renderHook } from '@testing-library/react'
import type { NodeInfo, ToolName } from '@sun-world/editor'
import type { HistoryState } from '@sun-world/editor'
import { useEditorCanvas, type EditorCanvasAdapter } from './useEditorCanvas'

function createFakeEditor() {
  let toolListener = () => undefined
  let zoomListener = (_value: number) => undefined
  let treeListener = (_nodes: NodeInfo[]) => undefined
  let historyListener = (_state: HistoryState) => undefined
  let selectionListener = (_ids: readonly string[]) => undefined
  let elementsListener = () => undefined
  const unsubscribeTool = vi.fn()
  const unsubscribeZoom = vi.fn()
  const unsubscribeTree = vi.fn()
  const unsubscribeHistory = vi.fn()
  const unsubscribeSelection = vi.fn()
  const unsubscribeElements = vi.fn()
  let panelAttrs = { width: 100 }
  const editor: EditorCanvasAdapter = {
    zoom: 1,
    setTool: vi.fn(),
    getActiveToolName: vi.fn(() => 'drag' as ToolName),
    toolChanged: vi.fn((listener) => {
      toolListener = listener
      return unsubscribeTool
    }),
    onZoomChange: vi.fn((listener) => {
      zoomListener = listener
      return unsubscribeZoom
    }),
    elementTreeChanged: vi.fn((listener) => {
      treeListener = listener
      return unsubscribeTree
    }),
    historyChanged: vi.fn((listener) => {
      historyListener = listener
      return unsubscribeHistory
    }),
    selectionChanged: vi.fn((listener) => {
      selectionListener = listener
      return unsubscribeSelection
    }),
    elementManagerChanged: vi.fn((listener) => {
      elementsListener = listener
      return unsubscribeElements
    }),
    undo: vi.fn(),
    redo: vi.fn(),
    canMoveSelection: vi.fn(),
    moveSelection: vi.fn(),
    exportSnapshot: vi.fn(),
    importSnapshot: vi.fn(),
    exportPng: vi.fn(),
    selectElement: vi.fn(),
    getElementPanelAttrs: vi.fn(() => panelAttrs),
    updateElement: vi.fn(),
    save: vi.fn(async () => undefined),
    destroy: vi.fn(),
  }
  return {
    editor,
    emitTool: toolListener,
    emitZoom: zoomListener,
    emitTree: treeListener,
    unsubscribeTool,
    unsubscribeZoom,
    unsubscribeTree,
    unsubscribeHistory,
    unsubscribeSelection,
    unsubscribeElements,
    emitHistory: (state: HistoryState) => historyListener(state),
    emitSelection: (ids: readonly string[]) => selectionListener(ids),
    emitElements: (attrs: { width: number }) => {
      panelAttrs = attrs
      elementsListener()
    },
  }
}

describe('useEditorCanvas', () => {
  it('creates one editor, forwards tools and releases subscriptions on cleanup', () => {
    const fake = createFakeEditor()
    const factory = vi.fn(() => fake.editor)
    const host = document.createElement('div')
    const { result, unmount, rerender } = renderHook(() =>
      useEditorCanvas(host, factory)
    )
    rerender()
    expect(factory).toHaveBeenCalledTimes(1)
    expect(result.current.activeTool).toBe('drag')

    act(() => result.current.selectTool('rect'))
    expect(fake.editor.setTool).toHaveBeenCalledWith('rect')
    act(() => result.current.selectNode('node-1', { additive: true }))
    expect(fake.editor.selectElement).toHaveBeenCalledWith('node-1', {
      additive: true,
    })
    expect(result.current.selectedId).toBeNull()
    act(() => fake.emitSelection(['node-1']))
    act(() => result.current.updateSelected({ width: 240 }))
    expect(fake.editor.updateElement).toHaveBeenCalledWith('node-1', {
      width: 240,
    })

    unmount()
    expect(fake.unsubscribeTool).toHaveBeenCalled()
    expect(fake.unsubscribeZoom).toHaveBeenCalled()
    expect(fake.unsubscribeTree).toHaveBeenCalled()
    expect(fake.unsubscribeHistory).toHaveBeenCalled()
    expect(fake.unsubscribeSelection).toHaveBeenCalled()
    expect(fake.unsubscribeElements).toHaveBeenCalled()
    expect(fake.editor.destroy).toHaveBeenCalled()
  })

  it('tracks history and multi-selection and forwards undo and redo', () => {
    const fake = createFakeEditor()
    const host = document.createElement('div')
    const factory = vi.fn(() => fake.editor)
    const { result } = renderHook(() => useEditorCanvas(host, factory))

    act(() => fake.emitHistory({ canUndo: true, canRedo: false }))
    act(() => fake.emitSelection(['one', 'two']))
    expect(result.current.canUndo).toBe(true)
    expect(result.current.canRedo).toBe(false)
    expect(result.current.selectedIds).toEqual(['one', 'two'])
    expect(result.current.selectedId).toBeNull()
    act(() => result.current.updateSelected({ width: 200 }))
    expect(fake.editor.updateElement).not.toHaveBeenCalled()
    act(() => fake.emitSelection(['one']))
    const previousUpdate = result.current.updateSelected
    act(() => fake.emitSelection([]))
    act(() => previousUpdate({ width: 300 }))
    expect(fake.editor.updateElement).not.toHaveBeenCalled()

    act(() => result.current.undo())
    act(() => result.current.redo())
    expect(fake.editor.undo).toHaveBeenCalledOnce()
    expect(fake.editor.redo).toHaveBeenCalledOnce()
  })

  it('refreshes selected attributes after a canvas transform', () => {
    const fake = createFakeEditor()
    const factory = vi.fn(() => fake.editor)
    const host = document.createElement('div')
    const { result } = renderHook(() => useEditorCanvas(host, factory))

    act(() => fake.emitSelection(['one']))
    expect(result.current.selectedAttrs).toEqual({ width: 100 })
    act(() => fake.emitElements({ width: 220 }))
    expect(result.current.selectedAttrs).toEqual({ width: 220 })
  })

  it('reports asynchronous save progress and completion', async () => {
    let finishSave: () => void = () => undefined
    const fake = createFakeEditor()
    vi.mocked(fake.editor.save).mockImplementation(
      () => new Promise<void>((resolve) => (finishSave = resolve))
    )
    const host = document.createElement('div')
    const factory = vi.fn(() => fake.editor)
    const { result } = renderHook(() => useEditorCanvas(host, factory))

    let savePromise: Promise<void> | undefined
    act(() => {
      savePromise = result.current.save()
    })
    expect(result.current.saveStatus).toBe('saving')
    await act(async () => {
      finishSave()
      await savePromise
    })
    expect(result.current.saveStatus).toBe('saved')
  })

  it('coalesces duplicate saves and keeps newer edits unsaved', async () => {
    const firstSave = Promise.withResolvers<void>()
    const fake = createFakeEditor()
    vi.mocked(fake.editor.save).mockReturnValueOnce(firstSave.promise)
    const host = document.createElement('div')
    const factory = vi.fn(() => fake.editor)
    const { result } = renderHook(() => useEditorCanvas(host, factory))

    act(() => {
      void result.current.save()
      void result.current.save()
      fake.emitHistory({ canUndo: true, canRedo: false })
    })
    expect(fake.editor.save).toHaveBeenCalledOnce()
    await act(async () => firstSave.resolve())
    expect(result.current.saveStatus).toBe('dirty')
    await act(() => result.current.save())
    expect(result.current.saveStatus).toBe('saved')
  })
})

it('waits for the loaded snapshot before enabling save and ignores a late first editor', async () => {
  const first = createFakeEditor()
  const second = createFakeEditor()
  const delayed = Promise.withResolvers<void>()
  const f1 = () => ({ ...first.editor, ready: delayed.promise })
  const f2 = () => second.editor
  const host = document.createElement('div')
  const { result, rerender } = renderHook(
    (factory: () => EditorCanvasAdapter) => useEditorCanvas(host, factory),
    { initialProps: f1 as () => EditorCanvasAdapter }
  )
  expect(result.current.editor).toBeNull()
  await act(() => result.current.save())
  expect(first.editor.save).not.toHaveBeenCalled()
  rerender(f2)
  await act(async () => delayed.reject(new Error('old')))
  expect(result.current.editor).toBe(second.editor)
  expect(result.current.loadFailed).toBe(false)
  expect(first.editor.destroy).toHaveBeenCalledOnce()
})
