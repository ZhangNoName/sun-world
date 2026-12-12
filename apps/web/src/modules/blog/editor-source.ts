import type {
  BlogDetail,
  DraftDetail,
  DraftDocument,
  DraftSummary,
} from './types'

export interface EditorSource {
  document: DraftDocument
  blogId: number | null
  baseRevision: number | null
  draftId?: string
  revision: number
  publishedRevision: number
  publication?: DraftSummary
}

export function fromArticle(article: BlogDetail): EditorSource {
  if (!article.id || !Number.isInteger(article.revision))
    throw new Error('文章版本不可用')
  return {
    document: {
      title: article.title,
      content: article.content,
      category:
        article.category && article.category > 0 ? article.category : null,
      tag: article.tag ?? [],
      author: article.author ?? '',
      abstract: article.abstract,
    },
    blogId: article.id,
    baseRevision: article.revision,
    revision: 0,
    publishedRevision: 0,
  }
}

export function fromDraft(draft: DraftDetail): EditorSource {
  return {
    document: draft.document,
    publication: draft,
    draftId: draft.draft_id,
    revision: draft.revision,
    publishedRevision: draft.published_revision,
    blogId: draft.blog_id,
    baseRevision: draft.base_revision,
  }
}
