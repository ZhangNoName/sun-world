import { useEffect, useState, type FormEvent } from 'react'
import {
  Dialog,
  DialogDescription,
  DialogTitle,
} from '@sun-world/base-ui/dialog'
import { Skeleton } from '@sun-world/base-ui/skeleton'
import { SunIcon } from '@sun-world/icons/react'
import { SwButton } from '@sun-world/ui/sw-button'
import { SwDialogContent } from '@sun-world/ui/sw-dialog'
import { SwInput } from '@sun-world/ui/sw-input'
import { toast } from '@sun-world/ui/toast'
import {
  type Answer,
  type Discussion,
  type CommentItem,
  request,
  message,
  dateTime,
  count,
} from './api'
import { AuthorAvatar } from './AuthorAvatar'

export function AddQuestion({
  onClose,
  onSaved,
}: {
  onClose: () => void
  onSaved: (id: string) => Promise<void>
}) {
  const [target, setTarget] = useState('')
  const [limit, setLimit] = useState('10')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setError('')
    setBusy(true)
    try {
      const result = await request('question', {
        target: target.trim(),
        limit: Number(limit),
      })
      await onSaved(result.question)
      toast.success(
        '本次保存 ' +
          result.count +
          ' 条回答' +
          (result.count < Number(limit) ? '，页面加载数量少于预期' : '')
      )
      onClose()
    } catch (reason) {
      setError(message(reason))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <SwDialogContent
        className="reader-modal sm:max-w-md"
        showCloseButton={!busy}
      >
        <DialogTitle>添加知乎问题</DialogTitle>
        <DialogDescription>
          按页面顺序读取，重复添加会更新回答并保留收藏。
        </DialogDescription>
        <form onSubmit={submit} className="grid gap-5">
          <SwInput
            id="target"
            label="问题链接或 ID"
            placeholder="https://www.zhihu.com/question/…"
            value={target}
            onValueChange={setTarget}
            required
            autoComplete="off"
            disabled={busy}
            maxLength={1024}
          />
          <SwInput
            id="limit"
            label="读取回答数"
            description="使用本机已导入的 Cookie，每次读取 1 到 20 条。"
            type="number"
            min={1}
            max={20}
            required
            value={limit}
            onValueChange={setLimit}
            disabled={busy}
          />
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <SwButton id="submit" size="lg" type="submit" loading={busy}>
            {busy ? '正在读取知乎回答…' : '读取并保存'}
          </SwButton>
        </form>
      </SwDialogContent>
    </Dialog>
  )
}

function Comments({
  items,
  root = false,
}: {
  items: CommentItem[]
  root?: boolean
}) {
  return (
    <ol id={root ? 'comment-list' : undefined}>
      {items.map((item) => (
        <li
          key={
            item.id ?? JSON.stringify([item.author, item.created, item.content])
          }
        >
          <div className="flex items-center gap-2">
            {root && <AuthorAvatar name={item.author} />}
            <strong className="truncate">{item.author}</strong>
            {item.likes != null && (
              <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
                <SunIcon name="thumbs-up" size={15} />
                {count(item.likes)}
              </span>
            )}
          </div>
          <div className={root ? 'ml-10' : ''}>
            <p className="mt-1 whitespace-pre-wrap leading-relaxed wrap-anywhere">
              {item.content}
            </p>
            {item.created != null && (
              <span className="text-xs text-muted-foreground">
                {new Date(item.created * 1000).toLocaleDateString('zh-CN')}
              </span>
            )}
            {item.replies.length > 0 && <Comments items={item.replies} />}
          </div>
        </li>
      ))}
    </ol>
  )
}

export function CommentDialog({
  answer,
  onClose,
}: {
  answer: Answer
  onClose: () => void
}) {
  const [snapshot, setSnapshot] = useState<Discussion>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    request('comments', { id: answer.id, refresh: revision > 0 }, signal)
      .then((data) => {
        if (!signal.aborted) setSnapshot(data)
      })
      .catch((reason) => {
        if (!signal.aborted) setError(message(reason))
      })
      .finally(() => {
        if (!signal.aborted) setBusy(false)
      })
    return () => controller.abort()
  }, [answer.id, revision])

  function statusText() {
    if (busy)
      return snapshot ? '正在刷新评论…' : '正在读取评论，首次加载可能需要几秒…'
    if (error) return error + (snapshot ? '。下方保留上次保存的评论。' : '')
    if (!snapshot) return ''
    const summary = snapshot.items.length
      ? '首屏 ' + snapshot.items.length + ' 条一级评论'
      : '暂无评论'
    return summary + ' · ' + dateTime(snapshot.fetched) + ' 保存'
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <SwDialogContent id="discussion" className="reader-modal sm:max-w-xl">
        <div>
          <DialogTitle>回答评论</DialogTitle>
          <DialogDescription className="mt-1 truncate">
            {answer.author || '未知作者'} 的回答
          </DialogDescription>
        </div>
        <p
          role="status"
          id="comment-status"
          className={
            error ? 'failed text-destructive' : 'text-muted-foreground'
          }
        >
          {statusText()}
        </p>
        <div
          tabIndex={0}
          className="min-h-0 overflow-y-auto overscroll-contain"
        >
          {busy && !snapshot && <Skeleton className="h-24" />}
          {snapshot && <Comments root items={snapshot.items} />}
        </div>
        <div className="flex items-center justify-between">
          <SwButton
            variant="outline"
            id="refresh-comments"
            loading={busy}
            onClick={() => {
              setBusy(true)
              setError('')
              setRevision((n) => n + 1)
            }}
          >
            <SunIcon name="refresh-cw" />
            刷新评论
          </SwButton>
          <a
            className="text-primary hover:underline"
            href={answer.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            去知乎查看
          </a>
        </div>
      </SwDialogContent>
    </Dialog>
  )
}
