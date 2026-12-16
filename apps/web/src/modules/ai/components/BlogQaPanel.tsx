import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'

import { SunIcon } from '@sun-world/icons/react'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { Label } from '@sun-world/base-ui/label'
import { Textarea } from '@sun-world/base-ui/textarea'

import {
  blogQaMessage,
  blogQaMode,
  fetchLocalArticle,
  type LocalArticle,
} from '../blog-qa-api'
import { useBlogQa } from '../hooks/useBlogQa'

const localExamples = [
  '博客问答怎样核对参考来源？',
  '草稿和公开文章有什么区别？',
  '取消 Agent 运行后会发生什么？',
]
const statuses = {
  accepted: '等待运行',
  running: '正在搜索和读取文章…',
  completed: '回答已完成',
  failed: '本次问答失败',
  cancelled: '已取消',
  interrupted: '运行已中断，请重新提问',
}

export default function BlogQaPanel() {
  const qa = useBlogQa()
  const input = useRef<HTMLTextAreaElement>(null)
  const mode = blogQaMode(qa.capabilities)
  const realSession = mode === 'formal' || mode === 'site'
  const fixtures = mode === 'fixtures'
  const isDeletingHistory = qa.historyDeletionStatus === 'pending'
  const examples = realSession
    ? [
        '博客里介绍了哪些 React 开发实践？',
        '怎样配置 AI 模型？',
        '文章中如何处理权限与账号？',
      ]
    : localExamples
  const running =
    qa.busy || qa.run?.status === 'running' || qa.run?.status === 'accepted'
  const reason = qa.capabilities?.reason
  const availabilityMessage = blogQaMessage(reason)
  const [question, setQuestion] = useState('')
  const [params] = useSearchParams()
  const articleParam = params.get('article') || ''
  const articleId =
    /^[1-9]\d*$/.test(articleParam) &&
    Number.isSafeInteger(Number(articleParam))
      ? Number(articleParam)
      : 0
  const [article, setArticle] = useState<LocalArticle | null>(null)
  const [articleError, setArticleError] = useState('')
  useEffect(() => {
    let mounted = true
    const abort = new AbortController()
    setArticle(null)
    setArticleError('')
    if (articleId > 0 && fixtures)
      void fetchLocalArticle(articleId, abort.signal)
        .then((value) => {
          if (mounted) setArticle(value)
        })
        .catch(() => {
          if (mounted) setArticleError('原文暂不可读')
        })
    return () => {
      mounted = false
      abort.abort()
    }
  }, [articleId, fixtures])

  const handleDeleteHistory = () => {
    if (
      qa.run &&
      window.confirm('删除此问答？问题、回答和参考来源将从历史中移除。')
    )
      void qa.deleteHistory(qa.run.id)
  }

  const needsLogin = realSession && !qa.user
  const loginRequired = needsLogin && reason === 'active_session_required'
  const canSubmit = Boolean(
    mode &&
    qa.user &&
    qa.capabilities?.enabled &&
    !isDeletingHistory &&
    !running &&
    question.trim()
  )
  return (
    <>
      <div className="blog-qa-body">
        {!qa.capabilities && !qa.error && <p role="status">正在连接…</p>}
        {fixtures && qa.capabilities && (
          <div className="blog-qa-notice" role="note">
            <strong>本地验证环境</strong>
            <span>{qa.capabilities.dataset} · 不连接生产数据</span>
            <span>模型：{qa.capabilities.model}</span>
          </div>
        )}
        {qa.user && (
          <div className="blog-qa-account">
            <span>{qa.user.display_name}</span>
            {realSession && qa.capabilities?.enabled && (
              <small>{qa.capabilities.model}</small>
            )}
            <Button size="sm" variant="ghost" onClick={() => void qa.logout()}>
              {realSession ? '退出登录' : '退出测试账号'}
            </Button>
          </div>
        )}
        {qa.error && <p role="alert">{qa.error}</p>}
        {qa.historyDeletionStatus === 'deleted' && (
          <p role="status">已删除此问答</p>
        )}
        {qa.capabilities && !qa.capabilities.enabled && !loginRequired && (
          <p role="status">{availabilityMessage}</p>
        )}
        {fixtures && !qa.user && (
          <Button onClick={() => void qa.login()}>使用本地测试账号</Button>
        )}
        {mode && !qa.run && !running && (
          <div className="blog-qa-examples" aria-label="示例问题">
            <p>试试这样问</p>
            {examples.map((text) => (
              <Button
                key={text}
                variant="outline"
                onClick={() => {
                  setQuestion(text)
                  input.current?.focus()
                }}
              >
                {text}
                <SunIcon name="arrow" />
              </Button>
            ))}
          </div>
        )}
        {qa.run && (
          <section
            className="blog-qa-answer"
            aria-label="问答结果"
            aria-busy={qa.busy || isDeletingHistory}
          >
            <div className="blog-qa-result-heading">
              <h2>{statuses[qa.run.status]}</h2>
              <Button
                variant="ghost"
                disabled={isDeletingHistory}
                onClick={() => void qa.refresh()}
              >
                刷新状态
              </Button>
            </div>
            <p className="blog-qa-question">{qa.run.question}</p>
            {qa.run.answer && (
              <p className="blog-qa-answer-text">{qa.run.answer}</p>
            )}
            {qa.run.error_code && (
              <p role="alert">{blogQaMessage(qa.run.error_code)}</p>
            )}
            {qa.run.sources.length > 0 && (
              <div className="blog-qa-sources">
                <h3>参考文章</h3>
                <ul>
                  {qa.run.sources.map((source) => (
                    <li key={source.article_id}>
                      <Link to={source.url}>{source.title}</Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {qa.canDeleteHistory && (
              <div className="blog-qa-history-actions">
                {qa.historyDeletionStatus === 'failed' && (
                  <p role="alert">删除未确认，请重试</p>
                )}
                <Button
                  variant="destructive"
                  disabled={isDeletingHistory}
                  onClick={handleDeleteHistory}
                >
                  {isDeletingHistory ? '正在删除…' : '删除此问答'}
                </Button>
              </div>
            )}
          </section>
        )}
        {articleId > 0 && fixtures && (
          <article className="blog-qa-answer" aria-label="参考原文">
            <Link to="/aigc/blog-qa">关闭原文</Link>
            <h2>{article?.title || '参考原文'}</h2>
            <p className="blog-qa-answer-text">
              {article?.content || articleError || '正在读取原文…'}
            </p>
          </article>
        )}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (canSubmit) void qa.send(question)
        }}
      >
        <Label className="sr-only" htmlFor="blog-qa-question">
          你想了解什么？
        </Label>
        <Textarea
          id="blog-qa-question"
          ref={input}
          value={question}
          maxLength={2000}
          rows={2}
          placeholder="你想了解什么？"
          onChange={(event) => setQuestion(event.target.value)}
          disabled={running || isDeletingHistory}
        />
        {needsLogin && (
          <Link
            to="/login?return_to=%2Faigc%2Fblog-qa"
            className="blog-qa-login"
          >
            登录后提问
          </Link>
        )}
        {running && (
          <Button
            type="button"
            variant="outline"
            onClick={() => void qa.stop()}
          >
            停止回答
          </Button>
        )}
        {!running && !loginRequired && (
          <Button
            type="submit"
            size="icon"
            aria-label="开始提问"
            disabled={!canSubmit}
          >
            <SunIcon name="send" />
          </Button>
        )}
      </form>
    </>
  )
}
