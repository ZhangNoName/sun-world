import type { ReactNode } from 'react'
import type { SunMarkdownHeading } from '@/shared/markdown'
import type {
  ApiRequestBody,
  ApiSuccessData,
  components,
} from '@sun-world/contracts'

export interface BlogCardProps {
  id: string | number
  title: string
  abstract: string
  publishTime: string
  lastUpdateTime: string
  tags: string[]
  category?: string
  cover?: string
  byteNum: number | string
  commentNum: number | string
  viewNum?: number | string
}

export interface CatalogItemType {
  id: string
  name: string
  level: number | string
  children?: CatalogItemType[]
  isopen?: boolean
  icon?: ReactNode
}

export type MarkdownHeadingItem = SunMarkdownHeading

export type BlogCreateContract = ApiRequestBody<'/blogs/', 'post'>

/** Shape returned by GET /blogs (paginated list endpoint). */
export type BlogListResponse =
  ApiSuccessData<'/blogs/', 'get'> extends never
    ? components['schemas']['BlogPage']
    : NonNullable<ApiSuccessData<'/blogs/', 'get'>>

export type BlogSortBy = 'updated_at' | 'created_at' | 'view_num'
export type BlogSortOrder = 'asc' | 'desc'

export interface BlogFilters {
  /** Omit a filter to keep it, or send null to clear it. */
  categoryId?: number | null
  tagId?: number | null
}

export interface BlogListQuery extends BlogFilters {
  keyword?: string
  sortBy?: BlogSortBy
  sortOrder?: BlogSortOrder
}

// ---- Base blog data ----

export type BlogStats =
  ApiSuccessData<'/base/', 'get'> extends never
    ? components['schemas']['BlogStats']
    : NonNullable<ApiSuccessData<'/base/', 'get'>>

export type BlogCategory = components['schemas']['Category']
export type BlogTag = components['schemas']['TagBase']

export type BlogCategoryList =
  ApiSuccessData<'/base/blog/category', 'get'> extends never
    ? BlogCategory[]
    : NonNullable<ApiSuccessData<'/base/blog/category', 'get'>>

export type BlogTagList =
  ApiSuccessData<'/base/blog/tag', 'get'> extends never
    ? BlogTag[]
    : NonNullable<ApiSuccessData<'/base/blog/tag', 'get'>>

export type CategoryResponse = BlogCategory
export type TagResponse = BlogTag
export type StatsResponse = BlogStats
export type CategoryListResponse = BlogCategoryList
export type TagListResponse = BlogTagList

/** Raw blog item from the API before mapping. */
export type BlogRawItem = components['schemas']['BlogBase'] & {
  created_at?: string
}

// ---- Blog detail ----

/**
 * Typed blog detail shape (correct spelling).
 *
 * Replaces the old misspelled `BlogDeatil` shape for new module code.
 * Keep callers on this module-owned type.
 */
export type BlogDetail =
  ApiSuccessData<'/blogs/{blog_id}', 'get'> extends never
    ? components['schemas']['BlogDetail']
    : NonNullable<ApiSuccessData<'/blogs/{blog_id}', 'get'>>

// ---- Create blog payload ----

/** Payload shape for creating or updating a blog post. */
export type CreateBlogPayload = Omit<BlogCreateContract, 'category' | 'tag'> & {
  category?: string | number
  tag?: (string | number | { name: string })[]
  author?: string | null
}

/** Successful blog creation response. */
export type CreateBlogResponse =
  ApiSuccessData<'/blogs/', 'post'> extends never
    ? components['schemas']['BlogCreateResult']
    : NonNullable<ApiSuccessData<'/blogs/', 'post'>>

// ---- View models ----

/** Mapped view model consumed by BlogCard and list templates. */
export type BlogListItem = BlogCardProps

/** Result shape returned by useBlogList. */
export interface BlogListViewModel extends BlogFilters {
  failedPage: number | null
  /** Mapped items for rendering. */
  items: BlogListItem[]
  /** Whether data is being loaded. */
  loading: boolean
  /** Whether more pages can be loaded. */
  hasMore: boolean
  /** Total number of items across all pages. */
  total: number
  /** Current search keyword sent to the blog list API. */
  keyword: string
  /** Current API sort field. */
  sortBy: BlogSortBy
  /** Current API sort order. */
  sortOrder: BlogSortOrder
  /** Load the first page (replaces current items). */
  loadFirstPage: () => Promise<void>
  /** Append the next page (infinite scroll / load-more). */
  loadMore: () => Promise<void>
  /** Update search/sort controls and reload from the first page. */
  updateQuery: (query: BlogListQuery) => Promise<void>
}

export type DraftDocument = components['schemas']['DraftDocument']
export type DraftSummary = components['schemas']['DraftSummary']
export type DraftReceipt = components['schemas']['DraftReceipt']
export type DraftDetail = components['schemas']['DraftDetail']
export type DraftSave = ApiRequestBody<'/blogs/drafts/{draft_id}', 'put'>
export type BlogHistoryItem = components['schemas']['BlogHistoryItem']
export type BlogHistoryDetail = components['schemas']['BlogHistoryDetail']
