import {
  memo,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import {
  Dialog,
  DialogDescription,
  DialogTitle,
} from '@sun-world/base-ui/dialog'
import { SunIcon } from '@sun-world/icons/react'
import { SwButton } from '@sun-world/ui/sw-button'
import { SwDialogContent } from '@sun-world/ui/sw-dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@sun-world/ui/sw-dropdown-menu'
import { SwInput } from '@sun-world/ui/sw-input'
import type { AiHistoryControls, AiUiConversation } from './types'

type Action = Parameters<AiHistoryControls['onManage']>[1] | 'export'
type Change = { conversation: AiUiConversation; action: Action }
type Result = {
  id?: string
  message: string
  error?: boolean
  conflict?: boolean
}
const labels = {
  rename: '重命名',
  archive: '归档',
  restore: '恢复',
  export: '导出 Markdown',
  delete: '删除',
}

const HistoryTrigger = memo(function HistoryTrigger({
  id,
  title,
  disabled,
}: Pick<AiUiConversation, 'id' | 'title'> & { disabled: boolean }) {
  return (
    <DropdownMenuTrigger
      asChild
      payload={id}
      disabled={disabled}
      aria-label={`管理聊天 ${title}`}
    >
      <SwButton type="button" variant="ghost" size="icon-lg">
        <SunIcon name="more-horizontal" />
      </SwButton>
    </DropdownMenuTrigger>
  )
})

export const AiHistoryList = memo(function AiHistoryList({
  conversations,
  activeId,
  onSelect,
  onDeleted,
  query,
  notice,
  controls,
  recentRef,
}: {
  conversations: AiUiConversation[]
  activeId?: string
  onSelect: (id: string) => void
  onDeleted: (id: string) => void
  query: string
  notice?: ReactNode
  controls?: AiHistoryControls
  recentRef: RefObject<HTMLButtonElement | null>
}) {
  const [editing, setEditing] = useState<Change | null>(null)
  const [title, setTitle] = useState('')
  const [pending, setPending] = useState<Change | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const operation = useRef<AbortController | null>(null)
  const returnFocus = useRef<HTMLButtonElement | null>(null)
  const archived = controls?.archived ?? false
  const disabled = !!(controls?.disabled || pending)
  const canManage = (id: string) =>
    !!controls && (controls.canManage?.(id) ?? true)
  const renaming = editing?.action === 'rename'
  const stale = !!(editing && result?.conflict)
  const nextTitle = title.trim()
  const valid = !renaming || (nextTitle.length > 0 && nextTitle.length <= 128)
  const exporting = pending?.action === 'export'
  const exportResult = result?.id === undefined ? result : null

  useEffect(
    () => () => {
      operation.current?.abort()
      operation.current = null
    },
    []
  )

  function close() {
    if (operation.current) return
    setEditing(null)
    setResult(null)
  }

  function focusTarget() {
    const trigger = returnFocus.current
    return trigger?.isConnected && !trigger.disabled
      ? trigger
      : recentRef.current
  }

  function cancelExport() {
    if (!exporting) return
    operation.current?.abort()
    operation.current = null
    setPending(null)
    setResult({ message: '已取消导出。' })
  }

  async function submit(change: Change) {
    const {
      conversation: { id },
      action,
    } = change
    if (
      !controls ||
      !canManage(id) ||
      disabled ||
      operation.current ||
      stale ||
      !valid
    )
      return
    const request = new AbortController()
    operation.current = request
    setPending(change)
    setResult(null)
    try {
      if (action === 'export') {
        if (!controls.onExport) return
        await controls.onExport(id, request.signal)
        if (!request.signal.aborted) setResult({ message: 'Markdown 已导出。' })
      } else {
        if (action === 'rename') await controls.onManage(id, action, nextTitle)
        else await controls.onManage(id, action)
        if (request.signal.aborted) return
        if (action === 'delete') onDeleted(id)
        setEditing(null)
      }
    } catch (error) {
      if (request.signal.aborted) return
      const conflict =
        error instanceof Error && error.name === 'HistoryConflict'
      setResult({
        id: action === 'export' ? undefined : id,
        error: true,
        conflict,
        message: conflict
          ? '会话已变化或正在生成，请核对最新记录后重试。'
          : `${action === 'export' ? '导出' : labels[action]}失败，请重试。`,
      })
    } finally {
      if (operation.current === request) {
        operation.current = null
        setPending(null)
      }
    }
  }

  function handleAction(change: Change) {
    if (disabled || operation.current) return
    if (change.action !== 'rename' && change.action !== 'delete') {
      void submit(change)
      return
    }
    setTitle(change.conversation.title)
    setResult(null)
    setEditing(change)
  }

  const error = result?.error && <p role="alert">{result.message}</p>
  const actions: Action[] = archived ? ['restore'] : ['rename', 'archive']
  if (controls?.onExport) actions.push('export')
  actions.push('delete')
  const list = (
    <nav
      className="sw-ai-conversation-list"
      aria-label={archived ? '已归档聊天' : '最近聊天'}
      aria-busy={controls?.loading}
    >
      {notice}
      {conversations.map((conversation) => (
        <div className="sw-ai-history-row" key={conversation.id}>
          <SwButton
            type="button"
            variant="ghost"
            aria-current={conversation.id === activeId ? 'page' : undefined}
            onClick={() => onSelect(conversation.id)}
          >
            <span>{conversation.title}</span>
          </SwButton>
          {canManage(conversation.id) && (
            <HistoryTrigger
              id={conversation.id}
              title={conversation.title}
              disabled={disabled}
            />
          )}
          {pending?.conversation.id === conversation.id &&
            !editing &&
            !exporting && <p role="status">正在处理…</p>}
          {!editing && result?.id === conversation.id && error}
        </div>
      ))}
      {controls?.hasMore ? (
        <SwButton
          type="button"
          variant="ghost"
          loading={controls.loading}
          onClick={controls.onLoadMore}
        >
          {controls.loading ? '正在加载…' : '加载更多聊天'}
        </SwButton>
      ) : !notice && !conversations.length ? (
        <p>
          {controls?.loading
            ? '正在加载聊天…'
            : query
              ? '没有匹配的聊天'
              : archived
                ? '暂无已归档聊天'
                : '开始聊天后会显示在这里'}
        </p>
      ) : null}
    </nav>
  )
  if (!controls) return list
  return (
    <>
      {(exporting || exportResult) && (
        <div className="flex items-center justify-between gap-1 px-3 text-sm">
          {exporting ? (
            <>
              <span className="truncate" role="status">
                正在导出“{pending.conversation.title}”…
              </span>
              <SwButton
                type="button"
                size="sm"
                variant="ghost"
                autoFocus
                onClick={cancelExport}
              >
                取消导出
              </SwButton>
            </>
          ) : (
            <>
              <span
                role={exportResult?.error ? 'alert' : 'status'}
                className={exportResult?.error ? 'text-destructive' : undefined}
              >
                {exportResult?.message}
              </span>
              <SwButton
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="关闭导出提示"
                onClick={() => {
                  setResult(null)
                  focusTarget()?.focus()
                }}
              >
                <SunIcon name="x" size="xs" />
              </SwButton>
            </>
          )}
        </div>
      )}
      <DropdownMenu
        onOpenChange={(open: boolean, { trigger }: { trigger?: Element }) => {
          if (open && trigger instanceof HTMLButtonElement)
            returnFocus.current = trigger
        }}
      >
        {({ payload }: { payload: unknown }) => {
          const conversation = conversations.find(({ id }) => id === payload)
          return (
            <>
              {list}
              <DropdownMenuContent align="end" aria-label="聊天操作">
                {actions.map((action) => (
                  <DropdownMenuItem
                    key={action}
                    disabled={
                      disabled || !conversation || !canManage(conversation.id)
                    }
                    variant={action === 'delete' ? 'destructive' : 'default'}
                    onClick={() => {
                      if (conversation) handleAction({ conversation, action })
                    }}
                  >
                    {labels[action]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </>
          )
        }}
      </DropdownMenu>
      {editing && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) close()
          }}
        >
          <SwDialogContent showCloseButton={false} finalFocus={focusTarget}>
            <DialogTitle>{renaming ? '重命名聊天' : '删除聊天？'}</DialogTitle>
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault()
                void submit(editing)
              }}
            >
              {renaming ? (
                <SwInput
                  label="聊天标题"
                  value={title}
                  maxLength={128}
                  required
                  autoFocus
                  disabled={!!pending}
                  readOnly={stale}
                  onValueChange={(value) => {
                    if (stale) return
                    setTitle(value)
                    setResult(null)
                  }}
                  error={!valid ? '请输入 1 至 128 个字符。' : undefined}
                />
              ) : (
                <DialogDescription className="break-all">
                  “{editing.conversation.title}”将从聊天历史列表中移除。
                </DialogDescription>
              )}
              {error}
              {stale && <p>请关闭此窗口，从最新聊天列表重新操作。</p>}
              <div className="sw-ai-settings-actions">
                <SwButton
                  type="button"
                  variant="ghost"
                  disabled={!!pending}
                  onClick={close}
                >
                  {stale ? '关闭' : '取消'}
                </SwButton>
                <SwButton
                  type="submit"
                  variant={renaming ? 'default' : 'destructive'}
                  loading={!!pending}
                  disabled={
                    disabled ||
                    stale ||
                    !valid ||
                    !canManage(editing.conversation.id)
                  }
                >
                  {renaming ? '保存' : '确认删除'}
                </SwButton>
              </div>
            </form>
          </SwDialogContent>
        </Dialog>
      )}
    </>
  )
})
