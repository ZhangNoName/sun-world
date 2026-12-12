import type { SWEditor } from '../editor'
import { EventManager } from './eventManager'

function createEditorDouble() {
  const canvas = document.createElement('canvas')
  const editor = {
    getCanvas: () => canvas,
    getToolManager: () => ({ getActiveTool: () => null }),
    changZoomAt: vi.fn(),
    deleteSelectedElement: vi.fn(),
    save: vi.fn().mockResolvedValue(undefined),
    undo: vi.fn(),
    redo: vi.fn(),
  }
  return { canvas, editor: editor as unknown as SWEditor, methods: editor }
}

describe('EventManager editor shortcuts', () => {
  it('routes history, deletion, and save shortcuts', () => {
    const { editor, methods } = createEditorDouble()
    const events = new EventManager(editor)

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true })
    )
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true })
    )
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }))
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', ctrlKey: true })
    )

    expect(methods.undo).toHaveBeenCalledTimes(1)
    expect(methods.redo).toHaveBeenCalledTimes(1)
    expect(methods.deleteSelectedElement).toHaveBeenCalledTimes(1)
    expect(methods.save).toHaveBeenCalledTimes(1)
    events.destroy()
  })

  it('does not intercept shortcuts from editable controls', () => {
    const { editor, methods } = createEditorDouble()
    const events = new EventManager(editor)
    const input = document.createElement('input')
    document.body.append(input)

    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Backspace',
        bubbles: true,
      })
    )

    expect(methods.deleteSelectedElement).not.toHaveBeenCalled()
    events.destroy()
    input.remove()
  })

  it('uses the host save handler with Command+S on macOS', () => {
    vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel')
    const { editor, methods } = createEditorDouble()
    const events = new EventManager(editor)
    const save = vi.fn()
    events.getInputBindingManager().registerHandler('save', save)
    const event = new KeyboardEvent('keydown', {
      key: 's',
      metaKey: true,
      cancelable: true,
    })
    window.dispatchEvent(event)
    expect(save).toHaveBeenCalledOnce()
    expect(methods.save).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(true)
    events.destroy()
  })
})

it.each(['pointerup', 'pointercancel'])(
  'queues one save until the tool finishes on %s',
  (end) => {
    const { editor, canvas } = createEditorDouble()
    const calls: string[] = []
    const tool = { onMouseDown: vi.fn(), onMouseUp: () => calls.push('finish') }
    vi.spyOn(editor, 'getToolManager').mockReturnValue({
      getActiveTool: () => tool,
    } as unknown as ReturnType<SWEditor['getToolManager']>)
    const events = new EventManager(editor)
    events.getInputBindingManager().registerHandler('save', () => {
      calls.push('save')
    })
    canvas.dispatchEvent(new MouseEvent('pointerdown', { button: 0 }))
    for (let i = 0; i < 2; i++) {
      const key = new KeyboardEvent('keydown', {
        key: 's',
        ctrlKey: true,
        cancelable: true,
      })
      window.dispatchEvent(key)
      expect(key.defaultPrevented).toBe(true)
    }
    expect(calls).toEqual([])
    canvas.dispatchEvent(
      new MouseEvent(end, { button: end === 'pointercancel' ? -1 : 0 })
    )
    expect(calls).toEqual(['finish', 'save'])
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 's', ctrlKey: true })
    )
    expect(calls).toEqual(['finish', 'save', 'save'])
    events.destroy()
  }
)
