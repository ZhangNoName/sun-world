import { API_ROUTES } from '@sun-world/contracts'
import { apiGet, apiPost } from '@/shared/api'

export function fetchBlogComments(
  blogId: number,
  page: number,
  signal?: AbortSignal
) {
  return apiGet(API_ROUTES.blog.comments, {
    path: { blog_id: blogId },
    query: { page, pageSize: 20 },
    config: { signal },
  })
}

export function submitBlogComment(blogId: number, content: string) {
  return apiPost(
    API_ROUTES.blog.comments,
    { content },
    { path: { blog_id: blogId } }
  )
}
