import { useCallback, useEffect } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router'
import { LoadingSkeleton } from '@sun-world/ui/loading-skeleton'

import { SunMarkdownPreview } from '@/shared/markdown'
import { buildBlogPostingJsonLd, useJsonLd, usePageMeta } from '@/shared/seo'
import { publishedSource } from '../media-source'
import { useArticleView } from '../composables/useArticleView'
import { useBlogReader } from '../composables/useBlogReader'
import { CatalogCard } from '../ui/CatalogCard'
import '../styles/blog-experience.css'

export function BlogDetailPage() {
  const params = useParams()
  const [search] = useSearchParams()
  const id = params.id?.replace(/^(\d+)\.html$/, '$1') || search.get('id') || ''
  if (!id.trim()) return <Navigate to="/home" replace />
  return <BlogArticle key={id} id={id} />
}

function BlogArticle({ id }: { id: string }) {
  const reader = useBlogReader(id)
  useArticleView(reader.blogInfo.id ?? 0)
  const imageSource = useCallback(
    (src: string) => publishedSource(src, Number(id)),
    [id]
  )
  usePageMeta({
    title: reader.blogInfo.title
      ? `${reader.blogInfo.title} - Sun World`
      : '博客详情 - Sun World',
    description: reader.articleDescription,
    canonical: reader.articleCanonical,
    ogType: 'article',
    noIndex: Boolean(reader.error),
  })
  useJsonLd(
    reader.blogInfo.id
      ? buildBlogPostingJsonLd({
          title: reader.blogInfo.title,
          description: reader.articleDescription,
          author: reader.blogInfo.author,
          datePublished: reader.blogInfo.created_at,
          dateModified: reader.blogInfo.updated_at,
          canonicalUrl: reader.articleCanonical,
          wordCount: reader.wordCount,
        })
      : null,
    'blog-posting'
  )
  useEffect(() => {
    void reader.loadBlog()
  }, [reader.loadBlog])
  return (
    <div className="blog-page">
      <main className="blog-page__article">
        {reader.loading ? (
          <LoadingSkeleton lines={5} />
        ) : reader.error ? (
          <p role="alert">{reader.error}</p>
        ) : (
          <>
            <header className="article-header">
              <h1>{reader.blogInfo.title}</h1>
              <div className="blog-meta article-header__meta">
                {reader.blogInfo.author ? (
                  <span className="article-header__author">
                    {reader.blogInfo.author}
                  </span>
                ) : null}
                <time dateTime={reader.blogInfo.created_at}>
                  {reader.publishedAt}
                </time>
              </div>
            </header>
            <div ref={reader.blogPreview} className="preview-container">
              <SunMarkdownPreview
                content={reader.blogInfo.content}
                imageSource={imageSource}
                onCatalog={reader.handlePreviewCatalog}
              />
            </div>
          </>
        )}
      </main>
      {reader.catalog.length ? (
        <aside className="blog-page__catalog">
          <CatalogCard
            catalog={reader.catalog}
            activeId={reader.activeHeadingId}
            onSelect={reader.scrollToHeading}
          />
        </aside>
      ) : null}
    </div>
  )
}

export default BlogDetailPage
