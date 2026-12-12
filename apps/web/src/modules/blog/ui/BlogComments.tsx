import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { components } from '@sun-world/contracts'
import { Button } from '@sun-world/base-ui/button'
import { Label } from '@sun-world/base-ui/label'
import { Textarea } from '@sun-world/base-ui/textarea'
import { useAuthStore } from '@/store/auth'
import { fetchBlogComments, submitBlogComment } from '../comments-api'
import './blog-comments.css'

export function BlogComments({ blogId }: { blogId: number }) {
  const status = useAuthStore((state) => state.status)
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<
    components['schemas']['CommentPage'] | null
  >(null)
  const [content, setContent] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [message, setMessage] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setIsLoading(true)
    setLoadError(false)
    void fetchBlogComments(blogId, page, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setResult(value)
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadError(true)
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [blogId, page, revision])

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (isSubmitting || !content.trim()) return
    setIsSubmitting(true)
    setMessage('')
    try {
      await submitBlogComment(blogId, content.trim())
      setContent('')
      setMessage('评论已提交，审核通过后公开。')
    } catch {
      setMessage(
        '提交失败。请检查登录状态；频繁提交时请等待 30 秒再试。内容已保留。'
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <section className="blog-comments" aria-labelledby="comments-title">
      <h2 id="comments-title" className="text-lg font-semibold">
        评论{result ? `（${result.total}）` : ''}
      </h2>
      <p>围绕文章交流，尊重彼此。评论审核通过后公开，请勿填写个人联系方式。</p>
      {status === 'authenticated' ? (
        <form onSubmit={(event) => void handleSubmit(event)}>
          <Label htmlFor="comment-content">写下你的看法</Label>
          <Textarea
            id="comment-content"
            value={content}
            maxLength={2000}
            required
            disabled={isSubmitting}
            onChange={(event) => setContent(event.target.value)}
          />
          <div className="blog-meta">
            <small>{content.length} / 2000</small>
            <Button type="submit" disabled={isSubmitting || !content.trim()}>
              {isSubmitting ? '提交中…' : '提交评论'}
            </Button>
          </div>
        </form>
      ) : (
        <p>
          <Link
            to={`/login?return_to=${encodeURIComponent(`/blog/${blogId}`)}`}
          >
            登录后参与评论
          </Link>
        </p>
      )}
      {message ? <p role="status">{message}</p> : null}
      {isLoading ? (
        <p role="status">正在加载评论…</p>
      ) : loadError ? (
        <div role="alert">
          评论加载失败。
          <Button
            variant="outline"
            onClick={() => setRevision((value) => value + 1)}
          >
            重试
          </Button>
        </div>
      ) : (
        <>
          {!result?.items.length ? (
            <p>暂无已公开评论，欢迎分享你的看法。</p>
          ) : null}
          {result?.items.map((comment) => (
            <article className="blog-comments__item" key={comment.id}>
              <header className="blog-meta">
                <strong>{comment.author_name}</strong>
                <time dateTime={comment.created_at}>
                  {new Date(comment.created_at).toLocaleDateString('zh-CN')}
                </time>
              </header>
              <p>{comment.content}</p>
            </article>
          ))}
          {result && (page > 1 || result.total > 20) ? (
            <nav className="blog-meta" aria-label="评论分页">
              <Button
                variant="outline"
                disabled={page <= 1}
                onClick={() => setPage((value) => value - 1)}
              >
                上一页
              </Button>
              <span>第 {page} 页</span>
              <Button
                variant="outline"
                disabled={page * 20 >= result.total}
                onClick={() => setPage((value) => value + 1)}
              >
                下一页
              </Button>
            </nav>
          ) : null}
        </>
      )}
    </section>
  )
}
