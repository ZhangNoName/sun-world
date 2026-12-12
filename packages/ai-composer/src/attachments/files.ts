export interface FileLimits {
  accept?: string
  maxFiles: number
  maxFileSize: number
  mode?: 'text' | 'image' | 'none' | 'command'
}

export interface FileValidationResult {
  accepted: File[]
  duplicates: File[]
  rejectedCount: number
  reason?: string
}

const textTypes = '.txt,.md,.csv,.json'
const imageTypes = '.jpg,.jpeg,.png,.webp'

export function acceptedTypes({ mode, accept }: FileLimits) {
  if (mode === 'image') return textTypes + ',' + imageTypes
  if (mode === 'text') return textTypes
  return accept
}

export function attachmentHint({ mode, maxFiles }: FileLimits) {
  if (!mode) return
  const image =
    mode === 'image'
      ? '静态图片 JPG、PNG、WebP，每张最多 2 MiB、2000 万像素。'
      : ''
  return `选择、粘贴或拖入 UTF-8 文本 TXT、MD、CSV、JSON，每份最多 32 KiB。${image}最多 ${maxFiles} 个，合计 3 MiB。`
}

function rejection(file: File, current: File[], limits: FileLimits) {
  const { mode, maxFiles } = limits
  if (mode === 'command') return '此指令不支持附件，请移除附件或取消指令。'
  if (!maxFiles) return '当前仅支持文本消息，请移除附件。'
  if (mode === 'none') return '当前模型不支持附件，请移除附件或更换模型。'
  if (current.length >= maxFiles) return `每次最多添加 ${maxFiles} 个附件。`
  if (mode) {
    if (!file.size) return '不能添加空文件。'
    if (Array.from(file.name).length > 160 || /[\\/\x00-\x1f]/.test(file.name))
      return '文件名无效，请改为 160 个字符以内的普通文件名。'
    if (matchesAccept(file, imageTypes)) {
      if (mode !== 'image') return '当前模型不支持图片，请移除图片或更换模型。'
      if (file.size > 2 * 1024 * 1024) return '每张图片不能超过 2 MiB。'
    } else if (matchesAccept(file, textTypes)) {
      if (file.size > 32 * 1024) return '每份文本不能超过 32 KiB。'
    } else return '不支持此文件格式。'
    if (
      current.reduce((size, item) => size + item.size, file.size) >
      3 * 1024 * 1024
    )
      return '附件合计不能超过 3 MiB。'
  }
  if (file.size > limits.maxFileSize || !matchesAccept(file, limits.accept))
    return '文件大小或格式不符合要求。'
}

export async function validateTextFiles(files: File[]) {
  for (const file of files) {
    if (!matchesAccept(file, textTypes)) continue
    try {
      const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as ArrayBuffer)
        reader.onerror = reader.onabort = reject
        reader.readAsArrayBuffer(file)
      })
      const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
      if (text.trim() && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) continue
    } catch {
      // A local read or strict UTF-8 decode failure must also block submission.
    }
    return `「${file.name}」无法作为 UTF-8 纯文本读取，请移除或替换。`
  }
}

export function validateIncomingFiles(
  current: File[],
  incoming: Iterable<File>,
  limits: FileLimits
): FileValidationResult {
  const accepted = [...current]
  const duplicates: File[] = []
  const keys = new Set(current.map(fileKey))
  let rejectedCount = 0
  let reason: string | undefined

  for (const file of incoming) {
    const key = fileKey(file)
    if (keys.has(key)) {
      duplicates.push(file)
      continue
    }
    const error = rejection(file, accepted, limits)
    if (error) {
      reason ??= error
      rejectedCount += 1
      continue
    }
    keys.add(key)
    accepted.push(file)
  }

  return { accepted, duplicates, rejectedCount, reason }
}

function fileKey(file: File) {
  return `${file.name}:${file.size}:${file.lastModified}`
}

function matchesAccept(file: File, accept?: string) {
  if (!accept?.trim()) return true
  const name = file.name.toLowerCase()
  const mime = file.type.toLowerCase()
  return accept
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
    .some((rule) => {
      if (rule.startsWith('.')) return name.endsWith(rule)
      if (rule.endsWith('/*')) return mime.startsWith(rule.slice(0, -1))
      return mime === rule
    })
}
