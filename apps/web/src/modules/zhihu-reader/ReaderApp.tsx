import { useEffect, useRef, useState } from 'react'
import { Badge } from '@sun-world/base-ui/badge'
import { Card } from '@sun-world/base-ui/card'
import { Skeleton } from '@sun-world/base-ui/skeleton'
import { SunIcon } from '@sun-world/icons/react'
import { List } from '@sun-world/ui/list'
import { SwButton } from '@sun-world/ui/sw-button'
import { SwInput } from '@sun-world/ui/sw-input'
import { SwSelect } from '@sun-world/ui/sw-select'
import { toast } from '@sun-world/ui/toast'
import { type Answer, request, message, count } from './api'
import { AnswerView } from './AnswerView'
import { AuthorAvatar } from './AuthorAvatar'
import { AddQuestion } from './ReaderDialogs'

function Entry({
  answer,
  active,
  showTitle,
}: {
  answer: Answer
  active: boolean
  showTitle: boolean
}) {
  const name = answer.author || '未知作者'
  return (
    <span className="entry" aria-current={active}>
      <span className="flex items-center gap-2">
        <AuthorAvatar name={name} />
        <strong className="truncate">{name}</strong>
        <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
          <SunIcon name="thumbs-up" size={15} />
          {count(answer.votes)}
        </span>
        {!!answer.favorite && (
          <SunIcon
            name="star"
            size={16}
            className="shrink-0 text-primary"
            fill="currentColor"
            title="已收藏"
            decorative={false}
          />
        )}
      </span>
      {showTitle && (
        <strong className="mt-2 block truncate">{answer.title}</strong>
      )}
      <span className="mt-2 line-clamp-2 leading-relaxed wrap-anywhere text-muted-foreground">
        {answer.content.slice(0, 160) || '暂无文本，请查看原文'}
      </span>
    </span>
  )
}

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
    <Card id="empty" className="items-center justify-center p-6 text-center">
      <SunIcon name="file-text" size={40} className="text-primary" />
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="text-muted-foreground">{description}</p>
      <SwButton onClick={onClick}>{label}</SwButton>
    </Card>
  )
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
  const [selected, setSelected] = useState('')
  const [reading, setReading] = useState(false)
  const [adding, setAdding] = useState(false)
  const [saving, setSaving] = useState(false)
  const list = useRef<HTMLDivElement>(null)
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
  const position = Math.max(
    0,
    visible.findIndex((a) => a.id === selected)
  )
  const answer = visible[position]
  const multiple = visible.some((a) => a.question !== answer.question)
  useEffect(() => {
    list.current
      ?.querySelector('[aria-current=true]')
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [answer?.id, reading])

  function selectScope(value: boolean, id = 'all') {
    setFavorites(value)
    history.replaceState(null, '', value ? '#favorites' : '/')
    setQuestion(id)
    setQuery('')
    setSelected('')
    setReading(false)
  }
  function read(a: Answer) {
    setSelected(a.id)
    setReading(true)
  }
  async function toggleFavorite() {
    if (saving) return
    setSaving(true)
    try {
      const { favorite } = await request('favorite', {
        id: answer.id,
        favorite: !answer.favorite,
      })
      setAnswers((rows) =>
        rows.map((a) => (a.id === answer.id ? { ...a, favorite } : a))
      )
      if (favorites && !favorite) {
        const adjacent = visible[position + 1] || visible[position - 1]
        setSelected((id) =>
          !id || id === answer.id ? (adjacent?.id ?? '') : id
        )
        if (!adjacent) setReading(false)
      }
      toast.success(
        favorite ? '已加入我的收藏' : '已取消收藏，仍可在全部回答中查看'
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
    if (!ready) return <Skeleton className="h-full" />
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
          label="浏览全部回答"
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
  return (
    <div className="library" data-reading={reading && !!answer}>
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
              全部回答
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
                setSelected('')
                setReading(false)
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
      <main data-empty={!answer}>
        <Card className="reader-card answer-sidebar">
          <div className="reader-toolbar">
            <SwSelect
              id="questions"
              label="按问题筛选"
              hideVisibleLabel
              popupClassName="question-options p-1"
              options={[
                { value: 'all', label: '全部问题' },
                ...Array.from(questions, ([value, label]) => ({
                  value,
                  label: (
                    <span className="question-title" title={label}>
                      {label}
                    </span>
                  ),
                })),
              ]}
              value={question}
              onValueChange={(value) => {
                setQuestion(value)
                setSelected('')
                setReading(false)
              }}
            />
            <span className="shrink-0 text-xs text-muted-foreground">
              {visible.length} 条
            </span>
          </div>
          <div
            className="reader-scroll"
            id="list"
            ref={list}
            aria-label="回答列表"
          >
            {answer && (
              <List
                items={visible}
                onSelect={read}
                renderItem={(a) => (
                  <Entry
                    answer={a}
                    active={answer.id === a.id}
                    showTitle={multiple}
                  />
                )}
              />
            )}
          </div>
          <div className="local-note">仅保存在本机</div>
        </Card>
        {answer ? (
          <AnswerView
            answer={answer}
            saving={saving}
            onFavorite={toggleFavorite}
            onBack={() => setReading(false)}
            position={position}
            total={visible.length}
            onNavigate={(step) => read(visible[position + step])}
          />
        ) : (
          emptyView()
        )}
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
