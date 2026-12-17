import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Badge } from '@sun-world/base-ui/badge'
import { Card } from '@sun-world/base-ui/card'
import { Skeleton } from '@sun-world/base-ui/skeleton'
import { SunIcon } from '@sun-world/icons/react'
import { SwButton } from '@sun-world/ui/sw-button'
import { SwInput } from '@sun-world/ui/sw-input'
import { SwSelect } from '@sun-world/ui/sw-select'
import { toast } from '@sun-world/ui/toast'
import { type Answer, request, message } from './api'
import { AnswerCard } from './AnswerCard'
import { AnswerView } from './AnswerView'
import { QuestionCard } from './QuestionCard'
import { AddQuestion } from './ReaderDialogs'

function Empty({
  title,
  description,
  label,
  onClick,
}: {
  title: string
  description: string
  label: string
  onClick: () => void
}) {
  return (
    <Card
      id="empty"
      className="min-h-72 items-center justify-center p-6 text-center"
    >
      <SunIcon name="file-text" size={40} className="text-primary" />
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="text-muted-foreground">{description}</p>
      <SwButton onClick={onClick}>{label}</SwButton>
    </Card>
  )
}

type Page = {
  questionId?: string
  answerId?: string
  top?: number
  focus?: string
}

export function ReaderApp() {
  const [answers, setAnswers] = useState<Answer[]>([])
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [favorites, setFavorites] = useState(
    () => location.hash === '#favorites'
  )
  const [query, setQuery] = useState('')
  const [question, setQuestion] = useState('all')
  const [page, setPage] = useState<Page>(() => history.state ?? {})
  const [adding, setAdding] = useState(false)
  const [saving, setSaving] = useState(false)
  const listPage = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function syncPage() {
      setPage(history.state ?? {})
      setFavorites(location.hash === '#favorites')
    }
    window.addEventListener('popstate', syncPage)
    return () => window.removeEventListener('popstate', syncPage)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    request('answers', {}, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) {
          setAnswers(rows)
          setReady(true)
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(message(reason))
      })
    return () => controller.abort()
  }, [])
  const questions = new Map<string, string>()
  for (const a of answers)
    if (!questions.has(a.question)) questions.set(a.question, a.title)
  const saved = answers.filter((a) => a.favorite)
  const scope = favorites
    ? saved.sort((a, b) => (b.favorite ?? 0) - (a.favorite ?? 0))
    : answers
  const keyword = query.trim().toLowerCase()
  const visible = scope.filter(
    (a) =>
      (question === 'all' || a.question === question) &&
      (!keyword ||
        [a.author || '', a.title, a.content].some((text) =>
          text.toLowerCase().includes(keyword)
        ))
  )
  const groups = new Map<string, Answer[]>()
  for (const item of visible) {
    const group = groups.get(item.question)
    if (group) group.push(item)
    else groups.set(item.question, [item])
  }
  const current = page.questionId ? groups.get(page.questionId) : undefined
  const position = current?.findIndex((a) => a.id === page.answerId) ?? -1
  const answer = current?.[position]

  useLayoutEffect(() => {
    if (!ready || !listPage.current) return
    listPage.current.scrollTop = page.top ?? 0
    if (page.focus)
      document.getElementById(page.focus)?.focus({ preventScroll: true })
  }, [page, ready])

  function openPage(next: Page, focus: string) {
    history.replaceState(
      { ...page, top: listPage.current?.scrollTop, focus },
      ''
    )
    history.pushState(next, '')
    setPage(next)
  }

  function selectScope(value: boolean, id = 'all') {
    setFavorites(value)
    history.replaceState(null, '', value ? '#favorites' : '/')
    setPage({})
    setQuestion(id)
    setQuery('')
    if (listPage.current) listPage.current.scrollTop = 0
  }

  function changeAnswer(a: Answer) {
    const next = { questionId: a.question, answerId: a.id }
    history.replaceState(next, '')
    setPage(next)
  }

  async function toggleFavorite(target: Answer) {
    if (saving) return
    setSaving(true)
    try {
      const { favorite } = await request('favorite', {
        id: target.id,
        favorite: !target.favorite,
      })
      setAnswers((rows) =>
        rows.map((a) => (a.id === target.id ? { ...a, favorite } : a))
      )
      if (
        favorites &&
        !favorite &&
        current &&
        history.state?.questionId === target.question
      ) {
        if (current.length === 1) {
          history.go(history.state.answerId ? -2 : -1)
        } else if (history.state.answerId === target.id) {
          const index = current.indexOf(target)
          changeAnswer(current[index + 1] || current[index - 1])
        }
      }
      toast.success(
        favorite ? '已加入我的收藏' : '已取消收藏，仍可在阅读库中查看'
      )
    } catch (reason) {
      toast.error(message(reason))
    } finally {
      setSaving(false)
    }
  }

  function emptyView() {
    if (error)
      return (
        <Empty
          title="阅读库暂时不可用"
          description={error}
          label="重新连接"
          onClick={() => location.reload()}
        />
      )
    if (!ready) return <Skeleton className="h-72" />
    if (!answers.length)
      return (
        <Empty
          title="从一个知乎问题开始"
          description="粘贴问题链接，把回答保存到这台电脑，随时回来阅读。"
          label="添加问题"
          onClick={() => setAdding(true)}
        />
      )
    if (favorites && !saved.length)
      return (
        <Empty
          title="还没有收藏"
          description="阅读时点击「收藏」，就能在这里找到这条回答。"
          label="浏览全部问题"
          onClick={() => selectScope(false)}
        />
      )
    return (
      <Empty
        title="没有匹配的回答"
        description="换个关键词，或查看所有问题。"
        label="清除筛选"
        onClick={() => selectScope(favorites)}
      />
    )
  }
  if (answer && current)
    return (
      <main className="library reading">
        <AnswerView
          answer={answer}
          saving={saving}
          onFavorite={() => toggleFavorite(answer)}
          onBack={() => history.back()}
          position={position}
          total={current.length}
          onNavigate={(step) => changeAnswer(current[position + step])}
        />
      </main>
    )

  if (current)
    return (
      <div className="library" ref={listPage}>
        <header>
          <div className="reader-bar">
            <SwButton
              id="back-to-questions"
              variant="ghost"
              onClick={() => history.back()}
            >
              <SunIcon name="chevron-left" />
              {favorites ? '我的收藏' : '问题列表'}
            </SwButton>
            <span className="ml-auto text-sm text-muted-foreground">
              {current.length} 条回答
            </span>
          </div>
        </header>
        <main>
          <h1 className="answer-heading">{current[0].title}</h1>
          <div id="answers" className="card-list">
            {current.map((item) => (
              <AnswerCard
                key={item.id}
                answer={item}
                saving={saving}
                onFavorite={() => toggleFavorite(item)}
                onRead={() =>
                  openPage(
                    { questionId: item.question, answerId: item.id },
                    'answer-' + item.id
                  )
                }
              />
            ))}
          </div>
        </main>
      </div>
    )

  return (
    <div className="library" ref={listPage}>
      <header>
        <div className="reader-bar">
          <div className="brand">
            <img src="/book.svg" width="34" height="34" alt="" />
            拾答
          </div>
          <nav aria-label="阅读范围">
            <SwButton
              id="all"
              variant="ghost"
              aria-pressed={!favorites}
              onClick={() => selectScope(false)}
            >
              <SunIcon name="list" />
              阅读库
            </SwButton>
            <SwButton
              id="saved"
              variant="ghost"
              aria-pressed={favorites}
              onClick={() => selectScope(true)}
            >
              <SunIcon name="star" />
              我的收藏<Badge variant="secondary">{saved.length}</Badge>
            </SwButton>
          </nav>
          <div className="reader-search">
            <SunIcon name="search" size={17} />
            <SwInput
              type="search"
              id="search"
              label="搜索问题、作者或正文"
              hideVisibleLabel
              placeholder="搜索问题、作者或正文"
              className="pl-9"
              value={query}
              onValueChange={(value) => {
                setQuery(value)
                if (listPage.current) listPage.current.scrollTop = 0
              }}
            />
          </div>
          <SwButton
            id="add"
            size="lg"
            disabled={!ready}
            onClick={() => setAdding(true)}
          >
            <SunIcon name="plus" />
            添加问题
          </SwButton>
        </div>
      </header>
      <main>
        {ready && answers.length > 0 && (
          <div className="library-filters">
            <div className="flex items-center gap-2">
              <h1>
                {keyword ? '搜索结果' : favorites ? '我的收藏' : '问题列表'}
              </h1>
              <Badge variant="secondary" className="bg-primary/10 text-primary">
                {groups.size}
              </Badge>
            </div>
            <SwSelect
              id="questions"
              label="按问题筛选"
              hideVisibleLabel
              showOverflowTooltip
              options={[
                { value: 'all', label: '全部问题' },
                ...Array.from(questions, ([value, label]) => ({
                  value,
                  label,
                })),
              ]}
              value={question}
              onValueChange={(value) => {
                setQuestion(value)
                if (listPage.current) listPage.current.scrollTop = 0
              }}
            />
          </div>
        )}
        {groups.size ? (
          <div id="list" className="card-list">
            {Array.from(groups, ([id, items]) => (
              <QuestionCard
                key={id}
                answers={items}
                onRead={() => openPage({ questionId: id }, 'question-' + id)}
              />
            ))}
          </div>
        ) : (
          emptyView()
        )}
        <div className="local-note">仅保存在本机</div>
      </main>
      {adding && (
        <AddQuestion
          onClose={() => setAdding(false)}
          onSaved={async (id) => {
            setAnswers(await request('answers'))
            selectScope(false, id)
          }}
        />
      )}
    </div>
  )
}
