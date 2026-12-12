import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { DialogPanel } from '@sun-world/ui/compound-controls'
import { SwButton } from '@sun-world/ui/sw-button'

import { fetchPendingDrafts } from '../api'
import type { DraftSummary } from '../types'

export function DraftList() {
  const [open, setOpen] = useState(false)
  return (
    <DialogPanel
      open={open}
      onOpenChange={setOpen}
      title="我的草稿"
      trigger={<SwButton variant="ghost">我的草稿</SwButton>}
    >
      {open && <DraftPage onSelect={() => setOpen(false)} />}
    </DialogPanel>
  )
}

function DraftPage({ onSelect }: { onSelect: () => void }) {
  const [page, setPage] = useState(0)
  const [rows, setRows] = useState<DraftSummary[]>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setRows(undefined)
    setFailed(false)
    void fetchPendingDrafts(page * 30)
      .then((result) => {
        if (active) setRows(result)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [page, attempt])
  if (failed)
    return (
      <div role="alert">
        读取草稿失败。
        <SwButton onClick={() => setAttempt(attempt + 1)}>重试</SwButton>
      </div>
    )
  if (!rows) return <p role="status">正在读取草稿…</p>
  return (
    <>
      {!rows.length && <p>暂无待发布的草稿。</p>}
      <div className="article-drafts">
        {rows.map((draft) => (
          <Link
            key={draft.draft_id}
            onClick={onSelect}
            to={`/write?draft=${draft.draft_id}`}
          >
            <strong>{draft.title || '未命名草稿'}</strong>
            <span>
              {draft.blog_id ? '修订' : '新文章'} ·{' '}
              {draft.scheduled_at
                ? (draft.schedule_attempts ? '等待重试 ' : '定时发布 ') +
                  new Date(
                    draft.next_attempt_at ?? draft.scheduled_at
                  ).toLocaleString()
                : draft.schedule_error
                  ? '定时发布未完成'
                  : draft.updated_at.replace('T', ' ').slice(0, 16)}
              {draft.publication_state === 'archived'
                ? ' · 原文已归档'
                : draft.publication_state === 'deleted'
                  ? ' · 原文已删除'
                  : draft.publication_state === 'changed'
                    ? ' · 公开版已更新'
                    : ''}
            </span>
          </Link>
        ))}
      </div>
      {(page > 0 || rows.length === 30) && (
        <div className="func-bar">
          <SwButton
            variant="outline"
            disabled={!page}
            onClick={() => setPage(page - 1)}
          >
            上一页
          </SwButton>
          <SwButton
            variant="outline"
            disabled={rows.length < 30}
            onClick={() => setPage(page + 1)}
          >
            下一页
          </SwButton>
        </div>
      )}
    </>
  )
}
