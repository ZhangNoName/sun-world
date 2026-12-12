import { fetchBlogById, fetchDraft } from './api'
import { fromArticle, fromDraft, type EditorSource } from './editor-source'
import { getBlogErrorMessage } from './errors'
import type { PublishAction } from './composables/useBlogAuthoring'
import { invalidateBlogStats } from './composables/useBlogBaseData'

export type Conflict = { kind: 'draft' | 'article'; latest: EditorSource }

export async function recoverPublication(
  id: string | undefined,
  saved: EditorSource,
  stage: Conflict['kind'],
  action: PublishAction,
  reason: unknown
): Promise<
  | Conflict
  | { kind: 'refresh'; latest: EditorSource; message: string }
  | { kind: 'error'; message: string }
> {
  const status = (reason as { status?: number } | null)?.status
  const scheduling = typeof action === 'object'
  if (
    !id ||
    (status !== 409 && !(stage === 'article' && (scheduling || status === 404)))
  ) {
    return {
      kind: 'error',
      message:
        (stage === 'article'
          ? '未确认发布结果，草稿已保存。'
          : '未能保存草稿。') + getBlogErrorMessage(reason),
    }
  }
  const latest = await fetchDraft(id)
  const sameRevision = latest.revision === saved.revision
  const matchingPlan =
    scheduling &&
    action.scheduledAt &&
    latest.revision === saved.revision + 1 &&
    Date.parse(latest.scheduled_at ?? '') === Date.parse(action.scheduledAt)
  // Editing is disabled for scheduled versions. Read back an uncertain result
  // without replaying a request against the newly received revision.
  if (
    stage === 'article' &&
    (saved.publication?.scheduled_at ||
      matchingPlan ||
      (sameRevision &&
        (scheduling || status === 404) &&
        latest.publication_state !== 'changed'))
  ) {
    if (latest.published_revision > saved.publishedRevision)
      invalidateBlogStats(true)
    const unchanged =
      sameRevision && latest.published_revision === saved.publishedRevision
    return {
      kind: 'refresh',
      latest: fromDraft(latest),
      message: unchanged
        ? '操作未完成，已重新读取草稿。' + getBlogErrorMessage(reason)
        : '',
    }
  }
  if (
    stage === 'article' &&
    !latest.scheduled_at &&
    latest.blog_id &&
    sameRevision
  ) {
    const article = await fetchBlogById(String(latest.blog_id))
    return { kind: 'article', latest: fromArticle(article) }
  }
  return { kind: 'draft', latest: fromDraft(latest) }
}
