import { Link } from 'react-router'
import { DraftList } from './DraftList'
import { useEffect, useState } from 'react'
import { DialogPanel } from '@sun-world/ui/compound-controls'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { SwInput } from '@sun-world/ui/sw-input'
import { fetchBlogById, fetchScheduling } from '../api'
import type { useBlogAuthoring } from '../composables/useBlogAuthoring'
import type { DraftSummary } from '../types'
import { fromArticle } from '../editor-source'

type Authoring = ReturnType<typeof useBlogAuthoring>
const failures = {
  conflict: '文章或草稿已更新，请核对版本。',
  unavailable: '原文章已归档或删除。',
  invalid: '请检查标题、署名、分类、标签和正文。',
  permission: '发布时账号没有管理员权限。',
  storage: '服务多次未能保存文章，请稍后再试。',
}

function localMinute(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16)
}

function ScheduleDialog({
  planned,
  disabled,
  persist,
}: {
  planned?: DraftSummary
  disabled: boolean
  persist: Authoring['persist']
}) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [available, setAvailable] = useState<boolean>()
  const [retry, setRetry] = useState(0)
  const label = planned?.scheduled_at ? '修改时间' : '定时发布'
  useEffect(() => {
    if (!open) return
    let active = true
    setAvailable(undefined)
    setError('')
    void fetchScheduling()
      .then((result) => {
        if (active) setAvailable(result)
      })
      .catch(() => {
        if (active) setError('无法确认定时发布服务状态。')
      })
    return () => {
      active = false
    }
  }, [open, retry])
  function confirm() {
    const date = new Date(value)
    if (
      !Number.isFinite(date.getTime()) ||
      date.getTime() <= Date.now() ||
      localMinute(date) !== value
    ) {
      setError('请选择有效的未来时间。')
      return
    }
    setOpen(false)
    void persist({ scheduledAt: date.toISOString() })
  }
  return (
    <DialogPanel
      open={open}
      onOpenChange={(next) => {
        if (next)
          setValue(
            planned?.scheduled_at
              ? localMinute(new Date(planned.scheduled_at))
              : ''
          )
        setOpen(next)
      }}
      title={label}
      trigger={
        <Button variant="outline" disabled={disabled}>
          {label}
        </Button>
      }
    >
      {available ? (
        <>
          <SwInput
            label="发布时间"
            type="datetime-local"
            value={value}
            onValueChange={(next) => {
              setValue(next)
              setError('')
            }}
            error={error || undefined}
            description={
              '使用本地时区 ' + Intl.DateTimeFormat().resolvedOptions().timeZone
            }
          />
          <p>
            到时将公开这个版本，所有访客都能阅读，博客问答也能引用正文。修改内容前请先取消定时。
          </p>
          <div className="func-bar">
            <Button variant="outline" onClick={() => setOpen(false)}>
              返回
            </Button>
            <Button disabled={disabled} onClick={confirm}>
              确认定时发布
            </Button>
          </div>
        </>
      ) : error || available === false ? (
        <>
          <p role="alert">
            {error || '当前服务未启用定时发布，仍可保存草稿或手动发布。'}
          </p>
          <Button variant="outline" onClick={() => setRetry(retry + 1)}>
            重试
          </Button>
        </>
      ) : (
        <p role="status">正在检查定时发布服务…</p>
      )}
    </DialogPanel>
  )
}

function publicationStatus({
  activity,
  dirty,
  source,
  published,
  scheduled,
}: Authoring) {
  if (activity === 'scheduling') return '正在更新发布时间…'
  if (activity === 'publishing') return '正在发布…'
  if (activity === 'saving') return '正在保存…'
  if (dirty) return '有未保存的修改'
  const state = source.publication?.publication_state
  if (state === 'archived') return '原文章已归档'
  if (state === 'deleted') return '原文章已删除'
  if (state === 'changed') return '公开版已更新'
  if (scheduled) return '取消定时后可编辑'
  if (published) return '已公开'
  return source.revision ? '草稿已保存，仅自己可见' : '私人草稿'
}

export default function PublicationActions({
  authoring,
}: {
  authoring: Authoring
}) {
  const {
    doc,
    source,
    dirty,
    conflict,
    activity,
    published,
    scheduled,
    persist,
    fork,
  } = authoring
  const [confirming, setConfirming] = useState(false)
  const [comparing, setComparing] = useState(false)
  const [failed, setFailed] = useState(false)
  async function compare() {
    setComparing(true)
    setFailed(false)
    try {
      const latest = await fetchBlogById(String(source.blogId))
      authoring.setConflict({ kind: 'article', latest: fromArticle(latest) })
    } catch {
      setFailed(true)
    } finally {
      setComparing(false)
    }
  }
  const planned = source.publication
  const state = planned?.publication_state
  const disabled = activity !== 'idle' || !!conflict
  const hidden = state === 'archived' || state === 'deleted'
  const changed = state === 'changed'
  const label = scheduled ? '提前发布' : source.blogId ? '发布更新' : '公开发布'
  const status = publicationStatus(authoring)
  return (
    <header className="func-bar">
      <div className="blog-meta">
        <h1>{source.blogId ? '编辑文章' : '写文章'}</h1>
        <span>{authoring.wordCount} 字</span>
        <span role="status">{status}</span>
        {source.blogId && !hidden && (
          <Link to={`/blog/${source.blogId}`}>查看公开版</Link>
        )}
      </div>
      <div className="blog-meta">
        <DraftList />
        {!scheduled && (
          <Button
            variant="outline"
            disabled={disabled || (!dirty && !!source.revision)}
            onClick={() => void persist()}
          >
            保存草稿
          </Button>
        )}
        {scheduled && (
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => void persist({ scheduledAt: null })}
          >
            取消定时
          </Button>
        )}
        {hidden && !scheduled && (
          <Button disabled={disabled} onClick={fork}>
            另存为新文章
          </Button>
        )}
        {changed && !scheduled && (
          <>
            <Button
              disabled={disabled || comparing || dirty}
              onClick={() => void compare()}
            >
              核对公开版
            </Button>
            {failed && <span role="alert">无法读取公开版，请稍后重试。</span>}
          </>
        )}
        {!hidden && !changed && !published && (
          <>
            <ScheduleDialog
              planned={planned}
              disabled={disabled}
              persist={persist}
            />
            <DialogPanel
              open={confirming}
              onOpenChange={setConfirming}
              title={label}
              trigger={<Button disabled={disabled}>{label}</Button>}
            >
              <p>
                确认将《{doc.title.trim() || '未命名文章'}》
                {source.blogId ? '的修改替换当前公开版' : '发布到博客'}
                吗？所有访客都可以阅读，博客问答也能引用正文。
              </p>
              <div className="func-bar">
                <Button variant="outline" onClick={() => setConfirming(false)}>
                  返回
                </Button>
                <Button
                  disabled={disabled}
                  onClick={() => {
                    setConfirming(false)
                    void persist(true)
                  }}
                >
                  确认发布
                </Button>
              </div>
            </DialogPanel>
          </>
        )}
        {published && <Button disabled>{label}</Button>}
        {planned?.schedule_error && !scheduled && (
          <span role="alert">
            定时发布未完成。{failures[planned.schedule_error]}
          </span>
        )}
        {planned?.scheduled_at && (
          <span role="status">
            {planned?.schedule_attempts ? '上次未能发布，将重试' : '已定时'} ·{' '}
            {new Date(
              planned.next_attempt_at ?? planned.scheduled_at
            ).toLocaleString()}
            （本地时间）
          </span>
        )}
      </div>
    </header>
  )
}
