import { SwInput } from '@sun-world/ui/sw-input'
import type { EditorElementPatch } from '../hooks/useEditorCanvas'

const fields = {
  x: 'X 坐标',
  y: 'Y 坐标',
  width: '宽度',
  height: '高度',
  rotation: '旋转角度 (°)',
} as const

export function EditorCanvasRight({
  zoom,
  selectedCount,
  name,
  attrs,
  onUpdate,
  onTyping,
  onSave,
}: {
  zoom: number
  selectedCount: number
  name?: string
  attrs: EditorElementPatch | null
  onUpdate: (patch: EditorElementPatch) => void
  onTyping?: (changed: boolean) => void
  onSave?: () => void
}) {
  return (
    <aside className="editor-sidebar editor-sidebar--right">
      <h2>属性</h2>
      <p className="zoom-label">
        缩放 {new Intl.NumberFormat('zh-CN', { style: 'percent' }).format(zoom)}
      </p>
      {selectedCount > 1 ? (
        <p className="editor-empty">已选择 {selectedCount} 个图层</p>
      ) : attrs ? (
        <div
          className="property-form"
          onChange={(event) => {
            const input = event.target
            if (input instanceof HTMLInputElement)
              onTyping?.(input.value !== input.defaultValue)
          }}
          onBlur={() => onTyping?.(false)}
          onKeyDown={(event) => {
            const save =
              (event.metaKey || event.ctrlKey) &&
              event.key.toLowerCase() === 's'
            if (
              !(event.target instanceof HTMLInputElement) ||
              event.nativeEvent.isComposing ||
              (!save && event.key !== 'Enter')
            )
              return
            event.preventDefault()
            event.stopPropagation()
            event.target.blur()
            if (save) onSave?.()
          }}
        >
          <SwInput
            key={`name:${attrs.name ?? name ?? ''}`}
            label="名称"
            defaultValue={attrs.name ?? name ?? ''}
            onValueCommit={(value) => {
              if (value !== (attrs.name ?? name ?? ''))
                onUpdate({ name: value })
            }}
          />
          {(Object.keys(fields) as (keyof typeof fields)[]).map((key) => {
            const raw = attrs[key] ?? 0
            const display =
              key === 'rotation'
                ? Number(((raw * 180) / Math.PI).toFixed(4))
                : raw
            return (
              <SwInput
                key={`${key}:${raw}`}
                label={fields[key]}
                type="number"
                step="any"
                defaultValue={String(display)}
                onBlur={({ currentTarget }) => {
                  const value = currentTarget.value
                  const numeric = Number(value)
                  if (!value.trim() || !Number.isFinite(numeric)) {
                    currentTarget.value = String(display)
                    return
                  }
                  if (numeric !== display)
                    onUpdate({
                      [key]:
                        key === 'rotation'
                          ? numeric * (Math.PI / 180)
                          : numeric,
                    })
                }}
              />
            )
          })}
        </div>
      ) : (
        <p className="editor-empty">选择图层后可编辑几何属性。</p>
      )}
    </aside>
  )
}
