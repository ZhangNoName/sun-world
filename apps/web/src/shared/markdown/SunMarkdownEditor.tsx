import { lazy, Suspense, useRef, useState, type ComponentType } from 'react'
import type { MDEditorProps } from '@uiw/react-md-editor/common'
import { useTheme } from '@/shared/design'
import { SunMarkdownPreview } from './SunMarkdownPreview'

const MarkdownEditor = lazy(() =>
  import('@uiw/react-md-editor/common').then((module) => ({
    default: module.default,
  }))
)

interface ImagePickerProps {
  initialFile?: File
  selection: string
  onClose: () => void
  onInsert: (src: string, alt: string) => void
}

interface Props extends Pick<MDEditorProps, 'value' | 'onChange'> {
  imagePicker?: ComponentType<ImagePickerProps>
  imageSource?: (src: string) => string
}

type InsertPoint = {
  start: number
  end: number
  text: string
  file?: File
}

// A cursor inside a previously inserted image selects that image, never its neighbors.
function imageRange(text: string, start: number, end: number) {
  if (start !== end) return { start, end }
  const offset = text.lastIndexOf('\n', start - 1) + 1
  const stop = text.indexOf('\n', start)
  const line = text.slice(offset, stop < 0 ? undefined : stop)
  const images = /!\[(?:\\.|[^\]\\])*\]\((?:<[^>]+>|[^\s()]+)(?:\s+"[^"]*")?\)/g
  for (const image of line.matchAll(images)) {
    const from = offset + image.index
    const to = from + image[0].length
    if (from < start && start < to) return { start: from, end: to }
  }
  return { start, end }
}

export function SunMarkdownEditor({
  imagePicker: Picker,
  imageSource,
  value,
  onChange,
}: Props) {
  const { resolvedMode } = useTheme()
  const root = useRef<HTMLDivElement>(null)
  const [point, setPoint] = useState<InsertPoint>()
  function open(file?: File) {
    const input = root.current?.querySelector('textarea')
    if (!input || !Picker) return
    const text = input.value
    setPoint({
      text,
      file,
      ...imageRange(text, input.selectionStart, input.selectionEnd),
    })
  }
  function close(replacement?: string) {
    setPoint(undefined)
    if (!point) return
    // Restore the saved range after the modal has released its focus trap.
    requestAnimationFrame(() => {
      const input = root.current?.querySelector('textarea')
      if (!input || input.value !== point.text) return
      input.focus({ preventScroll: true })
      input.setSelectionRange(point.start, point.end)
      if (replacement === undefined) return
      // Match the editor's insertText path to keep native undo history.
      if (!document.execCommand?.('insertText', false, replacement)) {
        const next =
          point.text.slice(0, point.start) +
          replacement +
          point.text.slice(point.end)
        onChange?.(next)
        const end = point.start + replacement.length
        requestAnimationFrame(() => input.setSelectionRange(end, end))
      }
    })
  }
  function insert(src: string, alt: string) {
    const description = alt.replace(/[\r\n]+/g, ' ').replace(/[\\[\]]/g, '\\$&')
    const url = src.replace(/\(/g, '%28').replace(/\)/g, '%29')
    close('![' + description + '](' + url + ')')
  }
  return (
    <div
      ref={root}
      className="sun-markdown-editor"
      data-color-mode={resolvedMode}
    >
      <Suspense fallback={<p>编辑器加载中…</p>}>
        <MarkdownEditor
          value={value}
          onChange={onChange}
          height="100%"
          preview="edit"
          components={{
            preview: (source) => (
              <SunMarkdownPreview content={source} imageSource={imageSource} />
            ),
          }}
          commandsFilter={(command) =>
            command.name === 'image' && Picker
              ? {
                  ...command,
                  buttonProps: {
                    'aria-label': '插入或替换图片',
                    title: '插入或替换图片 (Ctrl / ⌘ + K)',
                  },
                  execute: () => open(),
                }
              : command
          }
          textareaProps={{
            'aria-label': '文章正文',
            onPaste: (event) => {
              const file = event.clipboardData.files[0]
              if (!Picker || !file?.type.startsWith('image/')) return
              event.preventDefault()
              open(file)
            },
            onDragOver: (event) => {
              if (Picker && event.dataTransfer.types.includes('Files'))
                event.preventDefault()
            },
            onDrop: (event) => {
              const file = event.dataTransfer.files[0]
              if (!Picker || !file) return
              event.preventDefault()
              open(file)
            },
          }}
        />
      </Suspense>
      {point && Picker && (
        <Suspense fallback={<p role="status">正在打开图片库…</p>}>
          <Picker
            selection={point.text.slice(point.start, point.end)}
            initialFile={point.file}
            onClose={() => close()}
            onInsert={insert}
          />
        </Suspense>
      )}
    </div>
  )
}

export default SunMarkdownEditor
