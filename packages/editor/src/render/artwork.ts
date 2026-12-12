import type { BaseElement } from '../elements/baseElement.class'
import { ElementManager } from '../elements/elementManager'
import type { EditorDocumentSnapshotV1 } from '../document/editorDocument'
import { RectElement } from '../elements/react'
import type ViewportState from '../viewport/viewport'

function artworkBounds(elements: ElementManager) {
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  function visit(node: BaseElement) {
    if (!node.visible) return
    if (node instanceof RectElement && node.width && node.height) {
      const box = node.box
      left = Math.min(left, Math.floor(box.minX))
      top = Math.min(top, Math.floor(box.minY))
      right = Math.max(right, Math.ceil(box.maxX))
      bottom = Math.max(bottom, Math.ceil(box.maxY))
    }
    node.children.forEach(visit)
  }
  elements.getRootElements().forEach(visit)
  if (!(right > left && bottom > top)) return null
  return { left, top, right, bottom, width: right - left, height: bottom - top }
}

// Leave a visible document where it is. Otherwise keep artwork clear of
// the rulers and the bottom toolbar without changing its world coordinates.
export function frameArtwork(
  elements: ElementManager,
  viewport: ViewportState
) {
  const availableWidth = viewport.width - 72
  const availableHeight = viewport.height - 160
  if (availableWidth <= 0 || availableHeight <= 0) return
  const box = artworkBounds(elements)
  if (!box || !Object.values(box).every(Number.isSafeInteger)) return
  const start = viewport.canvasToScreen(box.left, box.top)
  const end = viewport.canvasToScreen(box.right, box.bottom)
  if (
    start.x >= 36 &&
    start.y >= 44 &&
    end.x <= viewport.width - 36 &&
    end.y <= viewport.height - 116
  )
    return
  const scale = Math.min(
    1,
    availableWidth / box.width,
    availableHeight / box.height
  )
  const x = 36 + (availableWidth - box.width * scale) / 2 - box.left * scale
  const y = 44 + (availableHeight - box.height * scale) / 2 - box.top * scale
  viewport.zoomTo(scale)
  viewport.move(x - viewport.x, y - viewport.y)
}

// Draw into a fixed-size thumbnail, even when the art is too large for PNG
// export. Listing projects must not create live editors or input listeners.
export function drawCanvasPreview(
  canvas: HTMLCanvasElement,
  snapshot: EditorDocumentSnapshotV1
): boolean {
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  const elements = new ElementManager()
  try {
    if (!elements.importSnapshot(snapshot)) return false
    const bounds = artworkBounds(elements)
    if (!bounds || !Object.values(bounds).every(Number.isSafeInteger))
      return false
    const { left, top, width, height } = bounds
    const zoom = 0.78 * Math.min(canvas.width / width, canvas.height / height)
    ctx.save()
    try {
      ctx.setTransform(
        zoom,
        0,
        0,
        zoom,
        (canvas.width - width * zoom) / 2 - left * zoom,
        (canvas.height - height * zoom) / 2 - top * zoom
      )
      elements.renderAll(ctx)
    } finally {
      ctx.restore()
    }
    return true
  } finally {
    elements.destroy()
  }
}

// Render document space directly so pan, zoom, rulers and selection handles
// never change the exported pixels.
export async function renderDocumentPng(
  elements: ElementManager
): Promise<Blob> {
  const box = artworkBounds(elements)
  if (!box) throw new Error('empty')
  const { width, height, left, top } = box
  if (width > 16384 || height > 16384 || width * height > 16777216)
    throw new RangeError('image-too-large')

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('canvas-unavailable')
  context.translate(-left, -top)
  elements.renderAll(context)
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('encoding-failed'))),
      'image/png'
    )
  )
}
