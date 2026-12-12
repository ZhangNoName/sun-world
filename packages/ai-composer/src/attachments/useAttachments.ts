import {
  useEffect,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
} from 'react'

import type { AiComposerProps, AiComposerSubmitPayload } from '../types'
import {
  acceptedTypes,
  attachmentHint,
  validateIncomingFiles,
  validateTextFiles,
  type FileLimits,
} from './files'

type Props = Pick<
  AiComposerProps,
  | 'files'
  | 'onFilesChange'
  | 'accept'
  | 'maxFiles'
  | 'maxFileSize'
  | 'attachmentMode'
  | 'canSubmitWithoutModel'
  | 'value'
  | 'modelId'
> & { commandId?: string; disabled: boolean }

export function useAttachments({
  files: controlled,
  onFilesChange,
  accept,
  maxFiles = 5,
  maxFileSize = 10 * 1024 * 1024,
  attachmentMode,
  canSubmitWithoutModel,
  value,
  modelId,
  commandId,
  disabled,
}: Props) {
  const [local, setLocal] = useState<File[]>([])
  const files = controlled ?? local
  const [duplicates, setDuplicates] = useState<string[]>([])
  const [rejected, setRejected] = useState('')
  const [checked, setChecked] = useState<{ files: File[]; error?: string }>()

  function rules(id: string, markdown: string, command?: string): FileLimits {
    const mode =
      attachmentMode && canSubmitWithoutModel?.(markdown, command)
        ? 'command'
        : attachmentMode?.(id)
    return {
      mode,
      accept,
      maxFileSize,
      maxFiles: mode ? Math.min(3, maxFiles) : maxFiles,
    }
  }

  const limits = rules(modelId, value, commandId)
  const restricted = Boolean(attachmentMode && files.length)
  const incompatibility = restricted
    ? validateIncomingFiles([], files, limits).reason
    : undefined
  const checking = restricted && !incompatibility && checked?.files !== files
  const error =
    incompatibility ||
    (restricted && checked?.files === files ? checked.error : undefined)

  useEffect(() => {
    if (!checking) return
    let active = true
    void validateTextFiles(files).then((error) => {
      if (active) setChecked({ files, error })
    })
    return () => {
      active = false
    }
  }, [checking, files])

  useEffect(() => {
    if (!duplicates.length) return
    const timer = window.setTimeout(() => setDuplicates([]), 2500)
    return () => window.clearTimeout(timer)
  }, [duplicates])

  function replace(next: File[]) {
    if (onFilesChange) onFilesChange(next)
    else setLocal(next)
    setChecked(undefined)
    setDuplicates([])
    setRejected('')
  }

  function add(incoming: Iterable<File>) {
    if (disabled) {
      setRejected('当前无法添加附件，请稍后重试。')
      return
    }
    const result = validateIncomingFiles(files, incoming, limits)
    if (result.accepted.length !== files.length) replace(result.accepted)
    setDuplicates([...new Set(result.duplicates.map((file) => file.name))])
    const count = result.rejectedCount
    setRejected(
      count
        ? count + ' 个文件未添加' + (attachmentMode ? '。' + result.reason : '')
        : ''
    )
  }

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    add(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
  }
  const onPaste = (event: ClipboardEvent<HTMLFormElement>) => {
    if (!event.clipboardData?.files?.length) return
    event.preventDefault()
    add(event.clipboardData.files)
  }
  const onDragOver = (event: DragEvent<HTMLFormElement>) => {
    if (event.dataTransfer?.types?.includes('Files')) event.preventDefault()
  }
  const onDrop = (event: DragEvent<HTMLFormElement>) => {
    if (!event.dataTransfer?.files?.length) return
    event.preventDefault()
    add(event.dataTransfer.files)
  }

  function validate(payload: AiComposerSubmitPayload) {
    if (!payload.files.length) return
    if (!maxFiles) return '当前仅支持文本消息，请移除附件。'
    if (!attachmentMode) return
    const result = validateIncomingFiles(
      [],
      payload.files,
      rules(payload.modelId, payload.markdown, payload.commandId)
    )
    return (
      result.reason ||
      (result.duplicates.length ? '请移除重复附件。' : undefined)
    )
  }

  const canPick =
    limits.maxFiles > 0 && limits.mode !== 'none' && limits.mode !== 'command'
  return {
    files,
    duplicates,
    rejected,
    checking,
    error,
    restricted,
    replace,
    validate,
    remove: (index: number) => replace(files.filter((_, i) => i !== index)),
    picker: canPick
      ? {
          accept: acceptedTypes(limits),
          hint: attachmentHint(limits),
          onChange,
          disabled,
        }
      : undefined,
    events: attachmentMode ? { onPaste, onDragOver, onDrop } : undefined,
  }
}
