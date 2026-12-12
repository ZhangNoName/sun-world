import { API_ROUTES } from '@sun-world/contracts'
import { apiDelete, apiGet, apiPost, apiPut } from '@/shared/api'
import type {
  BlogCategoryList,
  BlogCreateContract,
  BlogDetail,
  BlogHistoryItem,
  BlogHistoryDetail,
  BlogListResponse,
  BlogListQuery,
  BlogStats,
  BlogTagList,
  CreateBlogPayload,
  CreateBlogResponse,
  DraftSummary,
  DraftReceipt,
  DraftDetail,
  DraftSave,
} from './types'

function pageQuery(page: number, pageSize: number, options: BlogListQuery) {
  const keyword = options.keyword?.trim()
  return {
    page,
    pageSize,
    ...(keyword ? { keyword } : {}),
    ...(options.categoryId ? { categoryId: options.categoryId } : {}),
    ...(options.tagId ? { tagId: options.tagId } : {}),
    ...(options.sortBy ? { sortBy: options.sortBy } : {}),
    ...(options.sortOrder ? { sortOrder: options.sortOrder } : {}),
  }
}

export async function fetchBlogPage(
  page: number,
  pageSize: number,
  options: BlogListQuery = {},
  signal?: AbortSignal
): Promise<BlogListResponse> {
  return apiGet(API_ROUTES.blog.list, {
    query: pageQuery(page, pageSize, options),
    config: { signal },
  })
}

export async function fetchArchivedBlogs(
  page: number,
  pageSize: number,
  options: BlogListQuery = {},
  signal?: AbortSignal
): Promise<BlogListResponse> {
  return apiGet(API_ROUTES.blog.archived, {
    query: {
      ...pageQuery(page, pageSize, options),
      sortBy: options.sortBy ?? 'archived_at',
    },
    config: { signal },
  })
}

export function setBlogArchived(
  id: number,
  archived: boolean,
  expectedRevision: number
) {
  return apiPut(
    API_ROUTES.blog.archive,
    { archived, expected_revision: expectedRevision },
    {
      path: { blog_id: id },
      config: { suppressErrorToast: true },
    }
  )
}

export function fetchScheduling(): Promise<boolean> {
  return apiGet(API_ROUTES.blog.scheduling, {
    config: { suppressErrorToast: true },
  })
}

export function scheduleDraft(
  draftId: string,
  expectedRevision: number,
  scheduledAt: string | null
): Promise<DraftDetail> {
  return apiPut(
    API_ROUTES.blog.schedule,
    { expected_revision: expectedRevision, scheduled_at: scheduledAt },
    {
      path: { draft_id: draftId },
      config: { suppressErrorToast: true },
    }
  )
}

export async function fetchBlogById(id: string): Promise<BlogDetail> {
  return apiGet(API_ROUTES.blog.detail, { path: { blog_id: Number(id) } })
}

export function fetchBlogStats(): Promise<BlogStats> {
  return apiGet(API_ROUTES.base.summary)
}

export function fetchBlogCategories(): Promise<BlogCategoryList> {
  return apiGet(API_ROUTES.base.categories)
}

export function fetchBlogTags(): Promise<BlogTagList> {
  return apiGet(API_ROUTES.base.tags)
}

export async function createBlog(
  params: CreateBlogPayload
): Promise<CreateBlogResponse> {
  const payload = {
    ...params,
    author: params.author ?? undefined,
    category:
      params.category === undefined || params.category === null
        ? undefined
        : Number(params.category),
    tag: params.tag?.map(normalizeTagInput),
  } as BlogCreateContract

  return apiPost(API_ROUTES.blog.create, payload)
}

export function deleteBlog(
  id: string | number,
  expectedRevision: number
): Promise<unknown> {
  return apiDelete(API_ROUTES.blog.delete, {
    path: { blog_id: Number(id) },
    query: { expected_revision: expectedRevision },
    config: { suppressErrorToast: true },
  })
}

export function updateBlog(
  id: string | number,
  params: CreateBlogPayload
): Promise<unknown> {
  const payload = {
    ...params,
    id: Number(id),
    author: params.author ?? undefined,
    category:
      params.category === undefined || params.category === null
        ? undefined
        : Number(params.category),
    tag: params.tag?.map(normalizeTagInput),
  } as BlogCreateContract

  return apiPut(API_ROUTES.blog.update, payload, {
    path: { blog_id: Number(id) },
  })
}

function normalizeTagInput(
  item: NonNullable<CreateBlogPayload['tag']>[number]
): NonNullable<BlogCreateContract['tag']>[number] {
  if (typeof item === 'number') {
    return item
  }

  if (typeof item === 'string') {
    const numericId = Number(item)
    return Number.isFinite(numericId) ? numericId : { name: item }
  }

  return item
}

export function fetchPendingDrafts(offset = 0): Promise<DraftSummary[]> {
  return apiGet(API_ROUTES.blog.drafts, { query: { offset, limit: 30 } })
}

export function fetchDraft(draftId: string): Promise<DraftDetail> {
  return apiGet(API_ROUTES.blog.draft, {
    path: { draft_id: draftId },
    config: { suppressErrorToast: true },
  })
}

export function saveDraft(
  draftId: string,
  payload: DraftSave
): Promise<DraftDetail> {
  return apiPut(API_ROUTES.blog.draft, payload, {
    path: { draft_id: draftId },
    config: { suppressErrorToast: true },
  })
}

export function publishDraft(
  draftId: string,
  expectedRevision: number
): Promise<DraftReceipt> {
  return apiPost(
    API_ROUTES.blog.publish,
    { expected_revision: expectedRevision },
    { path: { draft_id: draftId }, config: { suppressErrorToast: true } }
  )
}

export function recordBlogView(blogId: number) {
  return apiPost(API_ROUTES.blog.views, undefined, {
    path: { blog_id: blogId },
    config: { suppressErrorToast: true },
  })
}

export function fetchBlogHistory(
  blogId: number,
  before?: number
): Promise<BlogHistoryItem[]> {
  return apiGet(API_ROUTES.blog.history, {
    path: { blog_id: blogId },
    query: { before, limit: 20 },
    config: { suppressErrorToast: true },
  })
}

export function fetchBlogRevision(
  blogId: number,
  revision: number
): Promise<BlogHistoryDetail> {
  return apiGet(API_ROUTES.blog.revision, {
    path: { blog_id: blogId, revision },
    config: { suppressErrorToast: true },
  })
}
