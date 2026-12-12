import type { EditorDocument } from '../document/editorDocument'
import type { BaseElement } from '../elements/baseElement.class'
import { ReparentElementCommand } from './documentCommands'

export type LayerDirection = 'forward' | 'backward'

// Paint order is back to front. Scan from the destination edge so each
// contiguous selection can move one slot without reversing its own order.
export function* layerMoves(
  document: EditorDocument,
  selection: readonly string[],
  direction: LayerDirection
) {
  const selected = new Set(selection)
  const parents = new Set<BaseElement>()
  for (const id of selected) {
    const parent = document.getById(id)?.parent
    if (!parent || parents.has(parent)) continue
    let ancestor: BaseElement | null = parent
    while (ancestor && ancestor !== document.rootElement) {
      if (selected.has(ancestor.id) || ancestor.locked || !ancestor.visible)
        break
      ancestor = ancestor.parent
    }
    if (ancestor === document.rootElement) parents.add(parent)
  }

  const step = direction === 'forward' ? 1 : -1
  for (const parent of parents) {
    const siblings = parent.children
    let available = false
    for (
      let i = step === 1 ? siblings.length - 1 : 0;
      i >= 0 && i < siblings.length;
      i -= step
    ) {
      const node = siblings[i]
      if (node.locked || !node.visible) available = false
      else if (!selected.has(node.id)) available = true
      else if (available)
        yield new ReparentElementCommand(document, node.id, parent.id, i + step)
    }
  }
}
