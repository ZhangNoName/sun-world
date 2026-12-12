import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import {
  Dialog,
  DialogDescription,
  DialogTitle,
} from '@sun-world/base-ui/dialog'
import { SunIcon } from '@sun-world/icons/react'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { SwDialogContent } from '@sun-world/ui/sw-dialog'

import {
  deleteBlog,
  fetchArchivedBlogs,
  fetchBlogPage,
  setBlogArchived,
} from '@/modules/blog/api'
import {
  DraftList,
  invalidateBlogStats,
  useBlogBaseData,
} from '@/modules/blog/authoring'
import type { BlogRawItem } from '@/modules/blog/types'
import { BLOG_IMAGE_UNAVAILABLE } from '@/shared/errors/error-codes'
import { useManageCopy } from '../manageCopy'
import {
  ManageDataPage,
  type ManageDataPageRef,
} from '../components/ManageDataPage'
import type { ManageColumn } from '../components/ManageTypes'
import './manage-editors.css'

type Action = 'archive' | 'restore' | 'delete'
type Change = { action: Action; id: number; title: string; revision: number }

export default function ManageBlogDataPage() {
  const copy = useManageCopy()
  const text = copy.blog
  const pageRef = useRef<ManageDataPageRef<BlogRawItem>>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const currentView = useRef<HTMLButtonElement>(null)
  const navigate = useNavigate()
  const [archived, setArchived] = useState(false)
  const [listStatus, setListStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading'
  )
  const [change, setChange] = useState<Change | null>(null)
  const [notice, setNotice] = useState<
    | Action
    | 'bodyUnavailable'
    | 'imageUnavailable'
    | 'missingRevision'
    | 'conflict'
  >()
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const submitting = useRef(false)
  const [metadataError, setMetadataError] = useState(false)
  const { categoryList, tagList, loadBlogBaseData } = useBlogBaseData(false)
  const loadMetadata = useCallback(() => {
    void loadBlogBaseData().then(
      () => setMetadataError(false),
      () => setMetadataError(true)
    )
  }, [loadBlogBaseData])
  useEffect(loadMetadata, [loadMetadata])

  const begin = useCallback(
    (action: Action, row: BlogRawItem, button: HTMLButtonElement) => {
      const { id, revision, title } = row
      if (
        !id ||
        revision == null ||
        !Number.isSafeInteger(revision) ||
        revision < 0
      ) {
        setNotice('missingRevision')
        return
      }
      trigger.current = button
      setFailed(false)
      setNotice(undefined)
      // Never look up a newer revision on behalf of an existing confirmation.
      setChange({ action, id, title, revision })
    },
    []
  )

  const blocked = saving || listStatus !== 'ready'
  const columns = useMemo<Array<ManageColumn<BlogRawItem>>>(
    () => [
      {
        key: 'title',
        title: text.title,
        search: {
          label: text.keyword,
          placeholder: text.searchTitle,
        },
        render: ({ row }) => (
          <>
            <strong className="block max-w-[min(66vw,24rem)] whitespace-normal break-all">
              {row.title || text.untitled}
            </strong>
            <div
              role="group"
              aria-label={`${text.actions} · ${row.title || text.untitled}`}
              className="manage-row-actions"
            >
              {!archived && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={blocked || !row.id}
                  onClick={() => navigate(`/write?article=${row.id}`)}
                >
                  {text.edit}
                </Button>
              )}
              {([archived ? 'restore' : 'archive', 'delete'] as const).map(
                (action) => (
                  <Button
                    key={action}
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={blocked || !row.id}
                    onClick={(event) => begin(action, row, event.currentTarget)}
                  >
                    {text.changes[action].label}
                  </Button>
                )
              )}
            </div>
          </>
        ),
      },
      {
        key: archived ? 'archived_at' : 'updated_at',
        title: archived ? text.archivedAt : text.updated,
        type: 'date',
      },
      {
        key: 'category',
        title: text.category,
        formatter: (value) =>
          value
            ? (categoryList.find((item) => item.id === value)?.name ??
              '#' + String(value))
            : '—',
      },
      {
        key: 'tag',
        title: text.tags,
        render: ({ value }) =>
          Array.isArray(value) && value.length
            ? value
                .map(
                  (id) =>
                    tagList.find((item) => item.id === id)?.name ?? '#' + id
                )
                .join('、')
            : '—',
      },
      { key: 'byte_num', title: text.words, type: 'number' },
      { key: 'comment_num', title: text.comments, type: 'number' },
      { key: 'view_num', title: text.views, type: 'number' },
    ],
    [archived, begin, blocked, text, navigate, categoryList, tagList]
  )

  async function applyChange() {
    if (!change || blocked || submitting.current) return
    submitting.current = true
    setSaving(true)
    setFailed(false)
    const { id, action, revision } = change
    try {
      if (action === 'delete') await deleteBlog(id, revision)
      else await setBlogArchived(id, action === 'archive', revision)
      invalidateBlogStats()
      setNotice(action)
    } catch (error) {
      const status = (error as { status?: number } | null)?.status
      if (action === 'restore' && status === 422) {
        setNotice(
          (error as { code?: string }).code === BLOG_IMAGE_UNAVAILABLE
            ? 'imageUnavailable'
            : 'bodyUnavailable'
        )
      } else if (status !== 409 && status !== 404) {
        setFailed(true)
        return
      } else setNotice('conflict')
    } finally {
      submitting.current = false
      setSaving(false)
    }
    setChange(null)
    void pageRef.current?.refresh()
  }

  return (
    <div className="manage-dictionaries-page">
      <div
        className="manage-data-page__toolbar-actions"
        role="group"
        aria-label={copy.nav.blog}
      >
        {[false, true].map((value) => (
          <Button
            type="button"
            key={String(value)}
            ref={archived === value ? currentView : undefined}
            variant={archived === value ? 'default' : 'outline'}
            aria-pressed={archived === value}
            disabled={saving}
            onClick={() => {
              if (value === archived) return
              setNotice(undefined)
              setChange(null)
              setArchived(value)
            }}
          >
            {value ? text.archived : text.published}
          </Button>
        ))}
        <Button
          type="button"
          variant="ghost"
          disabled={saving || listStatus === 'loading'}
          onClick={() => {
            setNotice(undefined)
            if (metadataError) loadMetadata()
            void pageRef.current?.refresh()
          }}
        >
          {text.refresh}
        </Button>
      </div>
      {metadataError && <p role="status">{text.metadataError}</p>}
      {notice &&
        (notice === 'bodyUnavailable' ||
        notice === 'imageUnavailable' ||
        notice === 'conflict' ||
        notice === 'missingRevision' ? (
          <p className="manage-editor-error" role="alert">
            {text[notice]}
          </p>
        ) : (
          <p role="status">{text.changes[notice].success}</p>
        ))}
      <ManageDataPage
        key={archived ? 'archived' : 'published'}
        ref={pageRef}
        selectable={false}
        title={copy.nav.blog}
        description={archived ? text.archivedDescription : text.description}
        columns={columns}
        rowKey={(row) => row.id ?? row.title}
        fetchPage={async ({ page, pageSize, search }, signal) => {
          setChange(null)
          setListStatus('loading')
          const keyword = String(search.title ?? '').trim()
          try {
            const result = archived
              ? await fetchArchivedBlogs(page, pageSize, { keyword }, signal)
              : await fetchBlogPage(
                  page,
                  pageSize,
                  {
                    keyword,
                    sortBy: 'updated_at',
                    sortOrder: 'desc',
                  },
                  signal
                )
            if (!signal.aborted) setListStatus('ready')
            return {
              rows: result.list ?? [],
              total: result.total ?? 0,
              page: result.page,
              pageSize: result.page_size,
            }
          } catch {
            if (!signal.aborted) setListStatus('error')
            throw new Error(copy.table.loadError)
          }
        }}
        toolbar={{
          right: (
            <div className="manage-row-actions">
              <DraftList />
              <Button onClick={() => navigate('/write')}>
                <SunIcon name="plus" />
                {text.newArticle}
              </Button>
            </div>
          ),
        }}
      />
      {change && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !submitting.current) setChange(null)
          }}
        >
          <SwDialogContent
            showCloseButton={false}
            className="max-h-[85dvh] overflow-y-auto"
            finalFocus={() =>
              trigger.current?.isConnected && !trigger.current.disabled
                ? trigger.current
                : currentView.current
            }
          >
            <DialogTitle>{text.changes[change.action].label}</DialogTitle>
            <DialogDescription>
              <strong className="mb-2 block break-all">
                {change.title || text.untitled}
              </strong>
              {text.changes[change.action].warning}
            </DialogDescription>
            {failed && (
              <p role="alert" className="manage-editor-error">
                {text.failure}
              </p>
            )}
            <div className="manage-row-actions justify-end">
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onClick={() => setChange(null)}
              >
                {text.cancel}
              </Button>
              <Button
                type="button"
                variant={change.action === 'delete' ? 'destructive' : 'default'}
                loading={saving}
                disabled={blocked}
                onClick={() => void applyChange()}
              >
                {text.changes[change.action].confirm}
              </Button>
            </div>
          </SwDialogContent>
        </Dialog>
      )}
    </div>
  )
}
