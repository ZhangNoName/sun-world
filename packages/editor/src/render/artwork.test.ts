import { ElementManager } from '../elements/elementManager'
import { GroupElement } from '../elements/group'
import { RectElement } from '../elements/react'
import ViewportState from '../viewport/viewport'
import { getStepByZoom } from '../support/rule.config'
import { drawCanvasPreview, frameArtwork, renderDocumentPng } from './artwork'

it('keeps artwork visible after importing at the ruler origin and switching to a narrow viewport', () => {
  const elements = new ElementManager()
  const viewport = new ViewportState()
  const layer = new RectElement({
    id: 'art',
    name: 'art',
    x: -10,
    y: 4,
    width: 32,
    height: 24,
  })
  elements.add(layer)
  elements.add(
    new RectElement({
      name: 'hidden',
      width: 10000,
      height: 10000,
      visible: false,
    })
  )
  const initial = elements.exportSnapshot()
  for (const width of [780, 390]) {
    viewport.updateDimensions(width, 844)
    frameArtwork(elements, viewport)
    const start = viewport.canvasToScreen(-10, 4)
    expect(start.x).toBeGreaterThan(20)
    expect(start.y).toBeGreaterThan(20)
    expect(start.x + 32).toBeLessThan(width)
    expect(viewport.scale).toBe(1)
  }
  expect(elements.exportSnapshot()).toEqual(initial)
  viewport.move(10, 5)
  const before = viewport.getRect()
  frameArtwork(elements, viewport)
  expect(viewport.getRect()).toEqual(before)
})

describe('document PNG', () => {
  it('crops visible artwork to world coordinates without UI, including a locked layer inside a moved group', async () => {
    const elements = new ElementManager()
    const group = new GroupElement({
      id: 'g',
      name: 'group',
      width: 800,
      height: 800,
    })
    const rect = new RectElement({
      id: 'a',
      name: 'a',
      width: 20,
      height: 10,
      locked: true,
    })
    elements.add(group)
    elements.add(rect, group.id)
    elements.add(
      new RectElement({
        name: 'hidden',
        width: 500,
        height: 500,
        visible: false,
      })
    )
    expect(rect.box.minX).toBe(0)
    elements.updateElement(group.id, { x: -30, y: 12 })
    elements.replaceSelection([group.id])
    const context = {
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      transform: vi.fn(),
      fillRect: vi.fn(),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as unknown as CanvasRenderingContext2D
    )
    const image = new Blob([], { type: 'image/png' })
    const encode = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation(function (this: HTMLCanvasElement, done, type) {
        expect([this.width, this.height, type]).toEqual([20, 10, 'image/png'])
        done(image)
      })
    await expect(renderDocumentPng(elements)).resolves.toBe(image)
    expect(encode).toHaveBeenCalledOnce()
    expect(context.translate).toHaveBeenCalledWith(30, -12)
    expect(context.fillRect).toHaveBeenCalledOnce()
    expect(elements.selectedIds).toEqual(['g'])
  })

  it('rejects empty and oversized artwork before allocating a canvas', async () => {
    const elements = new ElementManager()
    const create = vi.spyOn(document, 'createElement')
    await expect(renderDocumentPng(elements)).rejects.toThrow('empty')
    elements.add(new RectElement({ name: 'large', width: 9000, height: 9000 }))
    await expect(renderDocumentPng(elements)).rejects.toBeInstanceOf(RangeError)
    expect(create).not.toHaveBeenCalledWith('canvas')
  })
})

it('fits distant layers below one percent zoom with a bounded number of major ticks', () => {
  const manager = new ElementManager()
  for (const x of [0, 50_000]) {
    manager.add(
      new RectElement({ name: String(x), x, y: 0, width: 1000, height: 1000 })
    )
  }
  const viewport = new ViewportState()
  viewport.updateDimensions(390, 750)
  frameArtwork(manager, viewport)
  expect(viewport.canvasToScreen(0, 0).x).toBeGreaterThan(20)
  expect(viewport.canvasToScreen(51000, 1000).x).toBeLessThan(390)
  expect(viewport.scale).toBeLessThan(0.01)
  for (const scale of [viewport.scale, 0.0001, 0.00000000004, 1, 100]) {
    const spacing = getStepByZoom(scale) * scale
    expect(spacing).toBeGreaterThanOrEqual(49.99)
    expect(spacing).toBeLessThanOrEqual(125)
  }
})

it('previews large documents at a fixed resolution without changing the source', () => {
  const manager = new ElementManager()
  manager.add(new RectElement({ name: 'large', width: 9000, height: 9000 }))
  const input = manager.exportSnapshot()
  const canvas = document.createElement('canvas')
  canvas.width = 480
  canvas.height = 260
  const context = {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn(),
    transform: vi.fn(),
  }
  vi.spyOn(canvas, 'getContext').mockReturnValue(
    context as unknown as CanvasRenderingContext2D
  )
  expect(drawCanvasPreview(canvas, input)).toBe(true)
  expect(context.fillRect).toHaveBeenCalledTimes(1)
  expect(context.setTransform.mock.calls[0][0]).toBeCloseTo((260 * 0.78) / 9000)
  expect([canvas.width, canvas.height]).toEqual([480, 260])
  expect(input).toEqual(manager.exportSnapshot())
  expect(drawCanvasPreview(canvas, { version: 1, children: [] })).toBe(false)
  expect(context.clearRect).toHaveBeenCalledTimes(2)
})
