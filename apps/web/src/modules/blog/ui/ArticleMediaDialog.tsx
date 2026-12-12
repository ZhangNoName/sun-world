import { useEffect, useRef, useState } from 'react'

import {
  Dialog,
  DialogDescription,
  DialogTitle,
} from '@sun-world/base-ui/dialog'
import { FilePickerInput, FilePickerLabel } from '@sun-world/ui/form-controls'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { SwDialogContent } from '@sun-world/ui/sw-dialog'
import { SwInput } from '@sun-world/ui/sw-input'

import {
  mediaSource,
  previewSource,
  uploadArticleMedia,
  type ArticleMedia,
} from '../media-api'
import { ArticleMediaLibrary } from './ArticleMediaLibrary'

import './article-media.css'

const sources = ['本地上传', '我的图片', '外部链接'] as const
const formats = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

function validateFile(file?: File) {
  if (!file) return ''
  if (!formats.includes(file.type))
    return '请选择 PNG、JPEG、WebP 或 GIF 图片。'
  if (!file.size || file.size > 10 * 1024 * 1024)
    return '图片不能为空或超过 10 MiB。'
  return ''
}

function externalUrl(value: string) {
  const src = value.trim()
  if (!/^https:\/\/[^/\s<>\\][^\s<>\\]*$/i.test(src)) return ''
  try {
    const url = new URL(src)
    return url.username || url.password ? '' : src
  } catch {
    return ''
  }
}

function imageSelection(selection: string) {
  const image =
    /^!\[((?:\\.|[^\]\\\r\n])*)\]\((?:<([^>\r\n]+)>|([^\s<>]+))(?:\s+"[^"\r\n]*")?\)$/.exec(
      selection.trim()
    )
  const src = image?.[2] ?? image?.[3] ?? ''
  const internal = /^\/blog-media\/[a-f0-9]{32}$/.test(src)
  return {
    replace: !!image,
    alt: image
      ? image[1].replace(/\\([\\[\]])/g, '$1')
      : selection.trim().replace(/[\r\n]+/g, ' '),
    selected: internal ? src : '',
    link: internal ? '' : src,
  }
}

type UploadState =
  | { status: 'idle' | 'pending' | 'error' | 'invalid' }
  | { status: 'done'; image: ArticleMedia }

type Props = {
  initialFile?: File
  selection: string
  onClose: () => void
  onInsert: (src: string, alt: string) => void
}

export default function ArticleMediaDialog({
  initialFile,
  selection,
  onClose,
  onInsert,
}: Props) {
  const [initial] = useState(() => imageSelection(selection))
  const [source, setSource] = useState<(typeof sources)[number]>(
    initialFile || !initial.replace
      ? '本地上传'
      : initial.selected
        ? '我的图片'
        : '外部链接'
  )
  const [alt, setAlt] = useState(initial.alt)
  const [selected, setSelected] = useState(initial.selected)
  const [link, setLink] = useState(initial.link)
  const [confirmed, setConfirmed] = useState(false)
  const [file, setFile] = useState(initialFile)
  const [localUrl, setLocalUrl] = useState('')
  const [upload, setUpload] = useState<UploadState>({ status: 'idle' })
  const request = useRef<AbortController | null>(null)
  const [loaded, setLoaded] = useState('')
  const isUploading = upload.status === 'pending'
  const uploaded =
    upload.status === 'done' ? mediaSource(upload.image.media_id) : ''
  const fileError = validateFile(file)
  const url = externalUrl(link)
  const src = {
    本地上传: uploaded,
    我的图片: selected,
    外部链接: confirmed ? url : '',
  }[source]
  const preview = src
    ? previewSource(src)
    : source === '本地上传' && !fileError
      ? localUrl
      : ''
  const isReady = !!preview && preview === loaded
  const action = initial.replace ? '替换图片' : '插入图片'

  useEffect(() => {
    if (!file || fileError || uploaded) return
    const objectUrl = URL.createObjectURL(file)
    setLocalUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file, fileError, uploaded])

  useEffect(() => () => request.current?.abort(), [])

  function cancelUpload() {
    request.current?.abort()
    request.current = null
    setUpload({ status: 'idle' })
  }

  async function handleUpload() {
    if (!file || fileError || uploaded || request.current) return
    const controller = new AbortController()
    request.current = controller
    setUpload({ status: 'pending' })
    try {
      const media = await uploadArticleMedia(file, controller.signal)
      if (controller.signal.aborted) return
      setLocalUrl('')
      setUpload({ status: 'done', image: media })
    } catch (error) {
      if (controller.signal.aborted) return
      const status = (error as { status?: number } | null)?.status
      setUpload({ status: status === 422 ? 'invalid' : 'error' })
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <SwDialogContent
        className="article-media max-h-[85dvh] overflow-y-auto sm:max-w-xl"
        showCloseButton={false}
      >
        <div>
          <DialogTitle>{action}</DialogTitle>
          <DialogDescription>
            上传的图片默认私有，文章发布后随正文公开。
          </DialogDescription>
        </div>
        <div
          role="group"
          aria-label="图片来源"
          className="flex flex-wrap gap-2"
        >
          {sources.map((name) => (
            <Button
              key={name}
              variant={source === name ? 'default' : 'outline'}
              aria-pressed={source === name}
              disabled={isUploading}
              onClick={() => {
                if (source === name) return
                setSource(name)
                setLoaded('')
                setConfirmed(false)
              }}
            >
              {name}
            </Button>
          ))}
        </div>
        {source === '本地上传' && (
          <div className="sun-ui-field">
            <FilePickerLabel className="sr-only" htmlFor="article-photo">
              选择图片
            </FilePickerLabel>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                disabled={isUploading}
                onClick={() =>
                  document.getElementById('article-photo')?.click()
                }
              >
                {file ? '更换文件' : '选择图片'}
              </Button>
              {file && <span>当前文件「{file.name}」</span>}
            </div>
            <p id="article-photo-formats">
              PNG、JPEG、WebP 或 GIF，最多 10 MiB、2000 万像素。
              上传前请移除不想公开的照片定位等信息。
            </p>
            <FilePickerInput
              id="article-photo"
              className="hidden"
              tabIndex={-1}
              aria-describedby="article-photo-formats"
              accept={formats.join(',')}
              disabled={isUploading}
              onChange={(event) => {
                const next = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (!next || next === file) return
                setFile(next)
                setLocalUrl('')
                setLoaded('')
                setUpload({ status: 'idle' })
              }}
            />
            {fileError && <p role="alert">{fileError}</p>}
          </div>
        )}
        {source === '我的图片' && (
          <ArticleMediaLibrary
            selected={selected}
            onSelect={(next) => {
              setSelected(next)
              if (next !== selected) setLoaded('')
            }}
            onDeleted={() => {
              if (selected === uploaded) setUpload({ status: 'idle' })
              setSelected('')
              setLoaded('')
            }}
          />
        )}
        {source === '外部链接' && (
          <>
            <SwInput
              label="HTTPS 图片地址"
              type="url"
              value={link}
              placeholder="https://"
              onValueChange={(next) => {
                setLink(next)
                setConfirmed(false)
                setLoaded('')
              }}
              error={
                link && !url
                  ? '请填写有效且不含账号密码的 HTTPS 图片地址。'
                  : undefined
              }
            />
            <p>
              预览会在发布前向外部网站请求图片。发布后，读者也会向该网站发送请求。
            </p>
            {!confirmed && (
              <Button
                variant="outline"
                disabled={!url}
                onClick={() => setConfirmed(true)}
              >
                确认预览外链
              </Button>
            )}
          </>
        )}
        {preview && (
          <MediaPreview
            key={preview}
            src={preview}
            local={!src}
            onReady={() => setLoaded(preview)}
          />
        )}
        {source === '本地上传' && file && !fileError && (
          <UploadActions
            state={upload}
            canUpload={isReady}
            onUpload={handleUpload}
            onCancel={cancelUpload}
          />
        )}
        <SwInput
          label="替代文字"
          placeholder="描述图片内容，装饰图片可留空"
          value={alt}
          onValueChange={setAlt}
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button
            disabled={!src || !isReady}
            onClick={() => onInsert(src, alt)}
          >
            {action}
          </Button>
        </div>
      </SwDialogContent>
    </Dialog>
  )
}

function UploadActions({
  state,
  canUpload,
  onUpload,
  onCancel,
}: {
  state: UploadState
  canUpload: boolean
  onUpload: () => void
  onCancel: () => void
}) {
  if (state.status === 'done')
    return (
      <p role="status">
        {state.image.published
          ? '「我的图片」中已有相同图片，当前已公开。'
          : '已上传到「我的图片」。'}
      </p>
    )
  if (state.status === 'invalid')
    return <p role="alert">无法识别图片，请重新选择有效的图片文件。</p>
  if (state.status === 'pending')
    return (
      <div className="func-bar">
        <p role="status">正在上传图片…</p>
        <Button variant="outline" onClick={onCancel}>
          取消上传
        </Button>
      </div>
    )
  return (
    <>
      {state.status === 'error' && (
        <p role="alert">未能确认上传结果。可重试或查看「我的图片」。</p>
      )}
      <Button variant="outline" disabled={!canUpload} onClick={onUpload}>
        {state.status === 'error' ? '重试上传' : '上传到我的图片'}
      </Button>
    </>
  )
}

function MediaPreview({
  src,
  local,
  onReady,
}: {
  src: string
  local: boolean
  onReady: () => void
}) {
  const [status, setStatus] = useState<
    'loading' | 'ready' | 'error' | 'oversized'
  >('loading')
  if (status === 'oversized')
    return <p role="alert">图片超过 2000 万像素，请缩小后重试。</p>
  if (status === 'error')
    return (
      <div className="func-bar">
        <p role="alert">图片无法加载，请检查文件或地址。</p>
        <Button variant="outline" onClick={() => setStatus('loading')}>
          重试预览
        </Button>
      </div>
    )
  return (
    <div>
      {status === 'loading' && <p role="status">正在加载预览…</p>}
      <img
        alt="图片预览"
        src={src}
        referrerPolicy="no-referrer"
        onError={() => setStatus('error')}
        onLoad={({ currentTarget }) => {
          if (
            local &&
            currentTarget.naturalWidth * currentTarget.naturalHeight >
              20_000_000
          ) {
            setStatus('oversized')
            return
          }
          setStatus('ready')
          onReady()
        }}
      />
    </div>
  )
}
