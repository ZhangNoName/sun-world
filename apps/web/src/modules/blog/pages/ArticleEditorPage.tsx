import { lazy, Suspense, useEffect, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'

import { SwButton as Button } from '@sun-world/ui/sw-button'

import { AdminRouteGuard } from '@/modules/admin/components/AdminRouteGuard'
import { useAuthStore } from '@/store/auth'
import { fetchBlogById, fetchDraft } from '../api'
import { fromArticle, fromDraft, type EditorSource } from '../editor-source'
import { DraftList } from '../ui/DraftList'
import '../styles/blog-experience.css'

const loadWorkspace = () => import('../ui/ArticleWorkspace')
const ArticleWorkspace = lazy(loadWorkspace)

export function ArticleEditorPage() {
  const [search] = useSearchParams()
  const session = useAuthStore((state) => state.sessionRevision)
  const location = useLocation()
  const navigate = useNavigate()
  // Replacing the address of this open document must not remount the editor.
  // Other navigations and account changes always get a fresh loader.
  const entry = location.state?.editorEntry ?? location.key
  return (
    <AdminRouteGuard>
      <EditorLoader
        key={JSON.stringify([session, entry])}
        search={search}
        onSynced={({ draftId, blogId }) => {
          const query = draftId
            ? '?draft=' + draftId
            : blogId
              ? '?article=' + blogId
              : ''
          if (query && location.search !== query) {
            void navigate(
              { search: query },
              {
                replace: true,
                state: { editorEntry: entry },
                preventScrollReset: true,
              }
            )
          }
        }}
      />
    </AdminRouteGuard>
  )
}

function EditorLoader({
  search,
  onSynced,
}: {
  search: URLSearchParams
  onSynced: (source: EditorSource) => void
}) {
  const [{ draft, article }] = useState(() => ({
    draft: search.get('draft'),
    article: search.get('article'),
  }))
  const author = useAuthStore((state) => state.user?.name ?? '')
  const [initial, setInitial] = useState<EditorSource | null>(() =>
    draft || article
      ? null
      : {
          document: {
            title: '',
            content: '',
            author,
            category: null,
            abstract: '',
            tag: [],
          },
          blogId: null,
          baseRevision: null,
          revision: 0,
          publishedRevision: 0,
        }
  )
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!article && !draft) return
    // Fetch the editor in parallel with the selected document after the route guard.
    void loadWorkspace().catch(() => undefined)
    let active = true
    setFailed(false)
    const request = draft
      ? fetchDraft(draft).then(fromDraft)
      : fetchBlogById(String(article)).then(fromArticle)
    void request
      .then((result) => {
        if (active) setInitial(result)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [article, draft, attempt])
  if (failed)
    return (
      <main className="article-page">
        <p role="alert">读取文章或版本失败，请重试或打开其他草稿。</p>
        <div className="func-bar">
          <Button onClick={() => setAttempt(attempt + 1)}>重试</Button>
          <DraftList />
        </div>
      </main>
    )
  if (!initial)
    return (
      <main className="article-page" role="status">
        正在打开文章…
      </main>
    )
  return (
    <Suspense fallback={<p role="status">正在加载编辑器…</p>}>
      <ArticleWorkspace initial={initial} onSynced={onSynced} />
    </Suspense>
  )
}

export default ArticleEditorPage
