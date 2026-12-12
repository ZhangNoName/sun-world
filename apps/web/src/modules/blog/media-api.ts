import { API_ROUTES, type components } from '@sun-world/contracts'
import { apiDelete, apiGet, apiPost } from '@/shared/api'

export { mediaSource, previewSource } from './media-source'
export type ArticleMedia = components['schemas']['ArticleMedia']

export function uploadArticleMedia(
  file: File,
  signal: AbortSignal
): Promise<ArticleMedia> {
  const body = new FormData()
  body.append('file', file)
  return apiPost(API_ROUTES.blog.media, body, {
    config: { signal, timeout: 60000, suppressErrorToast: true },
  })
}

export function listArticleMedia(
  offset: number,
  signal: AbortSignal
): Promise<ArticleMedia[]> {
  return apiGet(API_ROUTES.blog.media, {
    query: { offset, limit: 12 },
    config: { signal, suppressErrorToast: true },
  })
}

export function deleteArticleMedia(id: string) {
  return apiDelete(API_ROUTES.blog.mediaItem, {
    path: { media_id: id },
    config: { suppressErrorToast: true },
  })
}
