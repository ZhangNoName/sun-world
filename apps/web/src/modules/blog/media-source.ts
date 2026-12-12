import { API_ROUTES } from '@sun-world/contracts'
import { API_BASE_URL } from '@/shared/config'

const local = /^\/blog-media\/([a-f0-9]{32})$/

export function mediaSource(id: string) {
  return '/blog-media/' + id
}

export function previewSource(src: string) {
  const match = local.exec(src)
  return match
    ? API_BASE_URL.replace(/\/$/, '') +
        API_ROUTES.blog.mediaPreview.replace('{media_id}', match[1])
    : src
}

export function publishedSource(src: string, blogId: number) {
  const match = local.exec(src)
  return match
    ? API_BASE_URL.replace(/\/$/, '') +
        API_ROUTES.blog.articleImage
          .replace('{blog_id}', String(blogId))
          .replace('{media_id}', match[1])
    : src
}
