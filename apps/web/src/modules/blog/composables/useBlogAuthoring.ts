import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { publishDraft, saveDraft, scheduleDraft } from '../api'
import { articleLength } from '../article-length'
import type { Conflict } from '../publication-recovery'
import { fromDraft, type EditorSource } from '../editor-source'
import type { DraftDetail, DraftDocument } from '../types'
import { invalidateBlogStats } from './useBlogBaseData'

function requiredField(doc: DraftDocument) {
  if (!doc.title.trim()) return '发布前请填写标题。'
  if (!doc.author.trim()) return '发布前请填写署名。'
  if (!doc.category && !doc.new_category) return '发布前请选择文章分类。'
  if (!doc.content.trim()) return '发布前请填写正文。'
}

type Activity = 'idle' | 'saving' | 'publishing' | 'scheduling'
export type PublishAction = boolean | { scheduledAt: string | null }

export function useBlogAuthoring(initial: EditorSource) {
  const [source, setSource] = useState(initial)
  const [doc, setDoc] = useState(initial.document)
  const [activity, setActivity] = useState<Activity>('idle')
  const [error, setError] = useState('')
  const [validationError, setValidationError] = useState('')
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const draftId = useRef(initial.draftId)
  const busy = useRef(false)
  const alive = useRef(false)
  const dirty = doc !== source.document
  const wordCount = useMemo(() => articleLength(doc.content), [doc.content])
  const scheduled = !!source.publication?.scheduled_at
  const published = Boolean(
    (!source.publication ||
      source.publication.publication_state === 'current') &&
    source.blogId &&
    source.revision === source.publishedRevision &&
    !dirty
  )

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const refreshScheduled = useCallback((latest?: DraftDetail) => {
    if (busy.current) return
    if (!latest) {
      setError('无法刷新定时发布状态，将自动重试。')
      return
    }
    setSource(fromDraft(latest))
    setDoc(latest.document)
    setError('')
  }, [])

  const edit = useCallback(
    (patch: Partial<DraftDocument>) => {
      if (scheduled || activity === 'scheduling') return
      setDoc((current) => ({ ...current, ...patch }))
      setError('')
      setValidationError('')
    },
    [scheduled, activity]
  )

  const persist = useCallback(
    async (publish: PublishAction = false) => {
      if (busy.current || conflict) return
      const scheduling = typeof publish === 'object'
      const validation =
        (publish === true || (scheduling && publish.scheduledAt)) &&
        requiredField(doc)
      if (validation) {
        setValidationError(validation)
        return
      }
      busy.current = true
      setActivity(scheduling ? 'scheduling' : publish ? 'publishing' : 'saving')
      setError('')
      let stage: Conflict['kind'] = 'draft'
      let saved = source
      try {
        const id = (draftId.current ??= crypto.randomUUID())
        if (dirty || !source.revision) {
          const result = await saveDraft(id, {
            expected_revision: source.revision,
            blog_id: source.blogId,
            base_revision: source.baseRevision,
            document: doc,
          })
          saved = { ...fromDraft(result), document: doc }
          setSource(saved)
        }
        if (!publish || !alive.current) return
        stage = 'article'
        if (scheduling) {
          const latest = await scheduleDraft(
            id,
            saved.revision,
            publish.scheduledAt
          )
          setSource(fromDraft(latest))
          setDoc(latest.document)
          return
        }
        const receipt = await publishDraft(id, saved.revision)
        const created = Boolean(doc.new_category || doc.new_tags?.length)
        invalidateBlogStats(created)
        const document = created
          ? {
              ...doc,
              tag: receipt.tag,
              category: receipt.category,
              new_category: null,
              new_tags: [],
            }
          : doc
        if (created) setDoc((current) => (current === doc ? document : current))
        setSource({
          ...saved,
          document,
          publication: receipt,
          blogId: receipt.blog_id,
          baseRevision: receipt.base_revision,
          publishedRevision: receipt.published_revision,
        })
      } catch (reason) {
        try {
          const { recoverPublication } = await import('../publication-recovery')
          const outcome = await recoverPublication(
            draftId.current,
            saved,
            stage,
            publish,
            reason
          )
          if (outcome.kind === 'refresh') {
            setSource(outcome.latest)
            setDoc((current) =>
              current === doc ? outcome.latest.document : current
            )
            setError(outcome.message)
          } else if (outcome.kind === 'error') setError(outcome.message)
          else setConflict(outcome)
        } catch {
          setError('无法获取最新版本，当前内容已保留。请稍后重试。')
        }
      } finally {
        busy.current = false
        setActivity('idle')
      }
    },
    [conflict, dirty, doc, source]
  )

  // Preserve edits typed during a request. A failed save waits for a retry or new edit.
  useEffect(() => {
    if (!dirty || activity !== 'idle' || error || conflict) return
    const timer = window.setTimeout(() => void persist(), 1500)
    return () => window.clearTimeout(timer)
  }, [activity, conflict, dirty, error, persist])

  function fork() {
    draftId.current = undefined
    setSource({
      revision: 0,
      publishedRevision: 0,
      blogId: null,
      baseRevision: null,
      document: { ...doc },
    })
    setError('')
    setValidationError('')
    setConflict(null)
  }

  function resolveConflict(keepLocal: boolean) {
    if (!conflict) return
    const latest = conflict.latest
    if (keepLocal && conflict.kind === 'draft') {
      // Never replace another tab's unsent changes. Fork a separate private draft.
      draftId.current = undefined
      setSource({
        ...source,
        draftId: undefined,
        publication: undefined,
        revision: 0,
        publishedRevision: 0,
        blogId: latest.blogId,
        baseRevision: source.baseRevision ?? latest.baseRevision,
        document: { ...doc },
      })
    } else if (keepLocal) {
      setSource({
        ...source,
        baseRevision: latest.baseRevision,
        publication: undefined,
        document: latest.document,
      })
    } else {
      draftId.current = latest.draftId
      setSource(latest)
      setDoc(latest.document)
    }
    setError('')
    setValidationError('')
    setConflict(null)
  }

  return {
    doc,
    edit,
    source,
    wordCount,
    dirty,
    published,
    scheduled,
    refreshScheduled,
    fork,
    setConflict,
    activity,
    error: error || validationError,
    conflict,
    persist,
    resolveConflict,
  }
}
