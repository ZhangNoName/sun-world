import { useEffect, useState } from 'react'

import {
  Dialog,
  DialogDescription,
  DialogTitle,
} from '@sun-world/base-ui/dialog'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { SwDialogContent } from '@sun-world/ui/sw-dialog'

import {
  deleteArticleMedia,
  listArticleMedia,
  mediaSource,
  previewSource,
  type ArticleMedia,
} from '../media-api'

type Props = {
  selected: string
  onSelect: (src: string) => void
  onDeleted: () => void
}

const pageSize = 12

export function ArticleMediaLibrary({ selected, onSelect, onDeleted }: Props) {
  const [offset, setOffset] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [images, setImages] = useState<ArticleMedia[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [deletion, setDeletion] = useState<'confirm' | 'pending' | 'error'>()
  const current = images.find(
    (image) => mediaSource(image.media_id) === selected
  )
  const canDelete = current && !current.in_use && !current.published
  const reload = () => setAttempt((count) => count + 1)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setStatus('loading')
    void listArticleMedia(offset, signal)
      .then((page) => {
        if (signal.aborted) return
        setImages(page)
        setStatus('ready')
      })
      .catch(() => {
        if (!signal.aborted) setStatus('error')
      })
    return () => controller.abort()
  }, [offset, attempt])

  async function handleDelete() {
    if (!canDelete || deletion !== 'confirm') return
    setDeletion('pending')
    try {
      await deleteArticleMedia(current.media_id)
    } catch {
      setDeletion('error')
      return
    }
    setDeletion(undefined)
    onDeleted()
    if (images.length === 1 && offset) setOffset(offset - pageSize)
    else reload()
  }

  if (status === 'loading') return <p role="status">正在读取我的图片…</p>
  if (status === 'error')
    return (
      <div className="func-bar">
        <p role="alert">读取图片失败。</p>
        <Button variant="outline" onClick={reload}>
          重试
        </Button>
      </div>
    )
  return (
    <>
      {images.length ? (
        <div className="article-media-list">
          {images.map((image) => {
            const src = mediaSource(image.media_id)
            const isSelected = selected === src
            return (
              <Button
                key={image.media_id}
                aria-pressed={isSelected}
                variant={isSelected ? 'default' : 'outline'}
                onClick={() => onSelect(src)}
              >
                <img src={previewSource(src)} alt="" loading="lazy" />
                <span>
                  {image.filename}
                  <br />
                  <small>
                    {image.published ? '已公开' : '私有'} ·{' '}
                    {image.in_use ? '已引用' : '未引用'}
                  </small>
                </span>
              </Button>
            )
          })}
        </div>
      ) : (
        <p>{offset ? '已到末页。' : '暂无图片。可先从本地上传。'}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!!(offset || images.length === pageSize) && (
          <>
            <Button
              variant="outline"
              disabled={!offset}
              onClick={() => setOffset(offset - pageSize)}
            >
              上一页
            </Button>
            <span>第 {offset / pageSize + 1} 页</span>
            <Button
              variant="outline"
              disabled={images.length < pageSize}
              onClick={() => setOffset(offset + pageSize)}
            >
              下一页
            </Button>
          </>
        )}
        {canDelete && (
          <Button variant="destructive" onClick={() => setDeletion('confirm')}>
            删除所选图片
          </Button>
        )}
      </div>
      {canDelete && (
        <Dialog
          open={!!deletion}
          onOpenChange={(open) => {
            if (!open && deletion !== 'pending') setDeletion(undefined)
          }}
        >
          <SwDialogContent showCloseButton={false}>
            <DialogTitle>删除未引用的图片？</DialogTitle>
            <DialogDescription className="break-all">
              「{current.filename}」删除后无法恢复。未保存的文稿可能仍在使用它。
            </DialogDescription>
            {deletion === 'error' ? (
              <>
                <p role="alert">
                  未能确认删除结果。图片可能已被引用，请刷新后核对。
                </p>
                <Button
                  onClick={() => {
                    setDeletion(undefined)
                    reload()
                  }}
                >
                  刷新列表
                </Button>
              </>
            ) : (
              <div className="func-bar">
                <Button
                  variant="outline"
                  disabled={deletion === 'pending'}
                  onClick={() => setDeletion(undefined)}
                >
                  取消删除
                </Button>
                <Button
                  variant="destructive"
                  loading={deletion === 'pending'}
                  onClick={handleDelete}
                >
                  {deletion === 'pending' ? '正在删除…' : '确认删除'}
                </Button>
              </div>
            )}
          </SwDialogContent>
        </Dialog>
      )}
    </>
  )
}
