import { useMemo, useState } from 'react'
import type { NodeInfo } from '@sun-world/editor'
import { SunIcon } from '@sun-world/icons/react'
import { Button } from '@sun-world/base-ui/button'

export function EditorCanvasTree({
  nodes,
  selectedIds,
  onSelect,
}: {
  nodes: NodeInfo[]
  selectedIds: readonly string[]
  onSelect: (
    id: string,
    modifiers?: { additive?: boolean; toggle?: boolean }
  ) => void
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])
  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  return (
    <div
      className="editor-tree"
      role="tree"
      aria-label="图层"
      aria-multiselectable="true"
    >
      {nodes.length ? (
        nodes
          .slice()
          .reverse()
          .map((node) => (
            <TreeNode
              key={node.id}
              node={node}
              level={0}
              selected={selected}
              expanded={expanded}
              onToggle={toggle}
              onSelect={onSelect}
            />
          ))
      ) : (
        <p className="editor-empty">暂无图层，使用矩形工具在画布中创建元素。</p>
      )}
    </div>
  )
}

function TreeNode({
  node,
  level,
  selected,
  expanded,
  blocked = false,
  onToggle,
  onSelect,
}: {
  node: NodeInfo
  level: number
  selected: ReadonlySet<string>
  expanded: Set<string>
  blocked?: boolean
  onToggle: (id: string) => void
  onSelect: (
    id: string,
    modifiers?: { additive?: boolean; toggle?: boolean }
  ) => void
}) {
  const hasChildren = node.children.length > 0
  const isExpanded = expanded.has(node.id)
  const isSelected = selected.has(node.id)
  const inactive = blocked || node.locked || !node.visible
  return (
    <div
      role="treeitem"
      aria-selected={isSelected}
      aria-expanded={hasChildren ? isExpanded : undefined}
    >
      <div
        className={`tree-item ${isSelected ? 'is-selected' : ''}`}
        style={{ paddingInlineStart: `${8 + level * 16}px` }}
      >
        {hasChildren ? (
          <Button
            type="button"
            className="tree-toggle"
            aria-label={isExpanded ? '折叠图层' : '展开图层'}
            onClick={() => onToggle(node.id)}
          >
            <SunIcon
              name={isExpanded ? 'chevron-down' : 'chevron-right'}
              size={14}
            />
          </Button>
        ) : (
          <span aria-hidden="true" className="tree-toggle">
            <SunIcon name="square" size={14} />
          </span>
        )}
        <Button
          type="button"
          className="tree-name"
          title={node.name || node.type}
          disabled={inactive}
          onClick={(event) =>
            onSelect(node.id, {
              additive: event.shiftKey,
              toggle: event.ctrlKey || event.metaKey,
            })
          }
        >
          {node.name || node.type}
          {node.locked ? '（已锁定）' : !node.visible ? '（已隐藏）' : ''}
        </Button>
      </div>
      {hasChildren && isExpanded
        ? node.children
            .slice()
            .reverse()
            .map((child) => (
              <TreeNode
                key={child.id}
                node={child}
                level={level + 1}
                selected={selected}
                expanded={expanded}
                blocked={inactive}
                onToggle={onToggle}
                onSelect={onSelect}
              />
            ))
        : null}
    </div>
  )
}
