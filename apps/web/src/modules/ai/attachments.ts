import { AiComposerSubmitError } from '@sun-world/ai-composer'
import type { AiUiProvider, AiUiProviderProfile } from '@sun-world/ai-ui'
import type { AiRunPayload } from './api'

export function attachmentMode(
  modelId: string,
  providers: AiUiProvider[],
  profiles: AiUiProviderProfile[]
) {
  const choice = modelId.startsWith('profile:')
    ? profiles.find((item) => modelId === 'profile:' + item.id)
    : providers.find((item) => modelId === 'model:' + item.id)
  // Older servers have no attachment contract. Do not show a picker there.
  if (typeof choice?.supportsImages !== 'boolean') return 'none'
  return choice.supportsImages ? 'image' : 'text'
}

async function encodeFile(file: File) {
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reader.onabort = () =>
      reject(new AiComposerSubmitError('读取附件失败，请重新选择。'))
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.readAsDataURL(file)
  })
  return { filename: file.name, data_base64: data }
}

export async function encodeFiles(
  files: File[],
  mode: ReturnType<typeof attachmentMode>
) {
  if (mode === 'none')
    throw new AiComposerSubmitError('当前模型不可用，请重新选择模型。')
  let total = 0
  for (const file of files) {
    total += file.size
    const text = /\.(txt|csv|json|md)$/i.test(file.name)
    if (!text && (mode !== 'image' || !/\.(png|jpe?g|webp)$/i.test(file.name)))
      throw new AiComposerSubmitError(
        '当前模型不支持该附件，请移除附件或切换模型。'
      )
    if (
      file.size === 0 ||
      file.size > (text ? 32768 : 2097152) ||
      files.length > 3 ||
      total > 3145728 ||
      Array.from(file.name).length > 160
    )
      throw new AiComposerSubmitError('请检查附件数量、名称和大小。')
  }
  return Promise.all(files.map(encodeFile))
}

export function pendingFiles(files: AiRunPayload['attachments']) {
  if (!files?.length) return {}
  return {
    filesPending: true,
    attachments: files.map(({ filename, data_base64: data }) => ({
      filename,
      media_type: 'application/octet-stream',
      size:
        (data.length * 3) / 4 -
        (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0),
    })),
  }
}
