import type {
  EditorDocumentNodeSnapshot,
  EditorDocumentSnapshotV1,
} from './editorDocument'
import { ElementType, FillType } from '../elements/element.config'

// Accept the original editor-data shape as well as the v1 document format.
// Validation must not construct elements or load resources from a file.
export function parseEditorSnapshot(
  value: unknown
): EditorDocumentSnapshotV1 | null {
  if (!isRecord(value) || value.version !== 1) return null
  const children = 'children' in value ? value.children : value.data
  const ids = new Set(['root'])
  if (
    !Array.isArray(children) ||
    !children.every((node) => isValidNode(node, 'root', ids, 1))
  )
    return null
  return { version: 1, children }
}

function isValidNode(
  value: unknown,
  expectedParentId: string,
  ids: Set<string>,
  depth: number
): value is EditorDocumentNodeSnapshot {
  if (depth > 256 || !isRecord(value) || !isRecord(value.transform))
    return false
  const type = value.type
  const transform = value.transform
  if (
    typeof value.id !== 'string' ||
    !value.id.trim() ||
    ids.has(value.id) ||
    typeof value.name !== 'string' ||
    (type !== ElementType.Rect && type !== ElementType.Group) ||
    typeof value.visible !== 'boolean' ||
    typeof value.locked !== 'boolean' ||
    value.parentId !== expectedParentId ||
    !Number.isFinite(value.width) ||
    !Number.isFinite(value.height) ||
    (value.opacity !== undefined && !Number.isFinite(value.opacity)) ||
    (value.fill !== undefined && !isValidFill(value.fill)) ||
    !['a', 'b', 'c', 'd', 'e', 'f'].every((key) =>
      Number.isFinite(transform[key])
    ) ||
    !Array.isArray(value.children)
  ) {
    return false
  }
  const id = value.id
  ids.add(id)
  return value.children.every((child) => isValidNode(child, id, ids, depth + 1))
}

function isValidFill(fill: unknown) {
  return (
    isRecord(fill) &&
    Object.values(FillType).some((type) => type === fill.type) &&
    (fill.color === undefined || typeof fill.color === 'string') &&
    (fill.imageUrl === undefined || typeof fill.imageUrl === 'string')
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
