import { lazy, Suspense, useEffect, useState } from 'react'
import { useBlocker } from 'react-router'

import {
  Dialog,
  DialogDescription,
  DialogTitle,
} from '@sun-world/base-ui/dialog'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { SwDialogContent } from '@sun-world/ui/sw-dialog'
import { SwInput } from '@sun-world/ui/sw-input'

import { previewSource } from '../media-source'
import type { EditorSource } from '../editor-source'
import { useBlogAuthoring } from '../composables/useBlogAuthoring'
import { useBlogBaseData } from '../composables/useBlogBaseData'

const SunMarkdownEditor = lazy(
  () => import('@/shared/markdown/SunMarkdownEditor')
)
const ArticleMediaDialog = lazy(() => import('./ArticleMediaDialog'))
const ScheduledPreview = lazy(() => import('./ScheduledPreview'))
const PublicationActions = lazy(() => import('./PublicationActions'))
const ArticleConflict = lazy(() => import('./ArticleConflict'))
const ArticleMetadata = lazy(() => import('./ArticleMetadata'))

export default function ArticleWorkspace({
  onSynced,
  initial,
}: {
  onSynced: (source: EditorSource) => void
  initial: EditorSource
}) {
  const authoring = useBlogAuthoring(initial)
  const { doc, edit, source, dirty, activity, error, conflict, scheduled } =
    authoring
  const { categoryList, tagList, loadBlogBaseData, loaded } =
    useBlogBaseData(false)
  const [metadataFailed, setMetadataFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const busy = activity !== 'idle'
  const blocker = useBlocker(dirty || busy)
  useEffect(() => {
    let active = true
    setMetadataFailed(false)
    void loadBlogBaseData().catch(() => {
      if (active) setMetadataFailed(true)
    })
    return () => {
      active = false
    }
  }, [loadBlogBaseData, attempt])
  useEffect(() => {
    if (!dirty && !busy) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy])

  useEffect(() => {
    if (!dirty && !busy && !conflict && blocker.state === 'unblocked')
      onSynced(source)
  }, [dirty, busy, conflict, source, onSynced, blocker.state])

  return (
    <main className="article-page">
      <Suspense fallback={<span>正在准备发布选项…</span>}>
        <PublicationActions
          key={scheduled ? source.revision : 'editing'}
          authoring={authoring}
        />
      </Suspense>
      {error && <p role="alert">{error}</p>}
      {metadataFailed && (
        <div role="alert">
          分类或标签加载失败，仍可保存草稿。
          <Button variant="ghost" onClick={() => setAttempt(attempt + 1)}>
            重试
          </Button>
        </div>
      )}
      {conflict && (
        <Suspense fallback={<p>正在读取版本差异…</p>}>
          <ArticleConflict
            authoring={authoring}
            categoryList={categoryList}
            tagList={tagList}
          />
        </Suspense>
      )}
      {scheduled ? (
        <Suspense fallback={<p>正在加载定时文章…</p>}>
          <ScheduledPreview
            authoring={authoring}
            categories={categoryList}
            tags={tagList}
          />
        </Suspense>
      ) : (
        <div className="article-fields" inert={activity === 'scheduling'}>
          <div className="title-container">
            <SwInput
              label="文章标题"
              value={doc.title}
              onValueChange={(title) => edit({ title })}
              placeholder="输入文章标题"
              maxLength={255}
            />
            <SwInput
              label="署名"
              value={doc.author}
              onValueChange={(author) => edit({ author })}
              placeholder="输入作者名"
              maxLength={255}
            />
            <SwInput
              label="文章摘要"
              value={doc.abstract}
              onValueChange={(abstract) => edit({ abstract })}
              placeholder="留空时取正文前 100 字"
              maxLength={1000}
            />
            <Suspense fallback={<span>正在加载分类和标签…</span>}>
              <ArticleMetadata
                blogId={source.blogId}
                disabled={busy || dirty || !!conflict}
                doc={doc}
                edit={edit}
                categories={categoryList}
                tags={tagList}
                loaded={loaded}
              />
            </Suspense>
          </div>
          <Suspense fallback={<p role="status">正在加载正文编辑器…</p>}>
            <SunMarkdownEditor
              imageSource={previewSource}
              imagePicker={ArticleMediaDialog}
              value={doc.content}
              onChange={(value) => edit({ content: value ?? '' })}
            />
          </Suspense>
        </div>
      )}
      <Dialog
        open={blocker.state === 'blocked'}
        onOpenChange={(open) => {
          if (!open) blocker.reset?.()
        }}
      >
        <SwDialogContent>
          <DialogTitle>离开编辑器？</DialogTitle>
          <DialogDescription>
            {dirty || busy
              ? '还有未保存的修改，离开后可能丢失。'
              : '草稿已保存。'}
          </DialogDescription>
          <div className="func-bar">
            <Button variant="outline" onClick={() => blocker.reset?.()}>
              继续编辑
            </Button>
            <Button onClick={() => blocker.proceed?.()}>离开</Button>
          </div>
        </SwDialogContent>
      </Dialog>
    </main>
  )
}
