import { useState } from 'react'
import { Card } from '@sun-world/base-ui/card'
import { SunIcon } from '@sun-world/icons/react'
import { SwButton } from '@sun-world/ui/sw-button'
import { SwTooltip } from '@sun-world/ui/sw-tooltip'
import { toast } from '@sun-world/ui/toast'
import { type Answer, count, dateTime } from './api'
import { AuthorAvatar } from './AuthorAvatar'
import { CommentDialog } from './ReaderDialogs'

type Props = {
  answer: Answer
  position: number
  total: number
  saving: boolean
  onFavorite: () => void
  onNavigate: (step: number) => void
  onBack: () => void
}
const sizes = ['标准字号', '大号字体', '小号字体']
export function AnswerView({
  answer,
  position,
  total,
  saving,
  onFavorite,
  onNavigate,
  onBack,
}: Props) {
  const [size, setSize] = useState(0)
  const [comments, setComments] = useState(false)
  const author = answer.author || '未知作者'
  function resize() {
    const next = (size + 1) % sizes.length
    setSize(next)
    toast.info(sizes[next])
  }
  return (
    <Card
      id="reader"
      role="region"
      aria-label="阅读回答"
      className="reader-card"
    >
      <div className="reader-toolbar">
        <SwButton id="back" variant="ghost" size="sm" onClick={onBack}>
          <SunIcon name="chevron-left" />
          列表
        </SwButton>
        <span className="source font-semibold text-primary">知乎回答</span>
        <div className="grow" />
        <SwTooltip content="切换字号">
          <SwButton
            variant="ghost"
            size="icon"
            aria-label="切换字号"
            id="size"
            onClick={resize}
          >
            Aa
          </SwButton>
        </SwTooltip>
        <a
          id="original"
          className="text-muted-foreground hover:text-primary"
          href={answer.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          查看原文
        </a>
        <SwButton
          id="bookmark"
          variant={answer.favorite ? 'default' : 'secondary'}
          loading={saving}
          aria-pressed={!!answer.favorite}
          onClick={onFavorite}
        >
          <SunIcon
            name="star"
            fill={answer.favorite ? 'currentColor' : 'none'}
          />
          {answer.favorite ? '已收藏' : '收藏'}
        </SwButton>
      </div>
      <div className="reader-scroll" key={answer.id} tabIndex={0}>
        <article>
          <h1>{answer.title}</h1>
          <div className="reader-byline">
            <AuthorAvatar name={author} />
            <div className="min-w-0">
              <strong id="author" className="block truncate text-base">
                {author}
              </strong>
              <span className="text-xs text-muted-foreground">
                {answer.time?.replace(/于(?=\d)/, '于 ')}
              </span>
            </div>
            <div className="reader-stats">
              <SunIcon name="thumbs-up" size={16} />
              {count(answer.votes)} 赞同
              <SwButton
                id="open-comments"
                variant="secondary"
                size="sm"
                className="ml-2 text-primary"
                aria-haspopup="dialog"
                onClick={() => setComments(true)}
              >
                <SunIcon name="message-circle" />
                {answer.comments == null
                  ? '查看评论'
                  : count(answer.comments) + ' 评论'}
                <SunIcon name="chevron-right" />
              </SwButton>
            </div>
          </div>
          <div id="content" data-size={size}>
            {answer.content?.replaceAll('\n', '\n\n') ||
              '没有获取到文本内容，请点击「查看原文」。'}
          </div>
          <p className="mt-9 text-xs text-muted-foreground">
            本机快照 · {dateTime(answer.fetched)} 保存
          </p>
        </article>
      </div>
      <footer className="reader-toolbar justify-between">
        <SwButton
          id="previous"
          variant="ghost"
          disabled={position === 0}
          onClick={() => onNavigate(-1)}
        >
          <SunIcon name="chevron-left" />
          上一篇
        </SwButton>
        <span className="text-muted-foreground tabular-nums">
          {position + 1} / {total}
        </span>
        <SwButton
          id="next"
          variant="ghost"
          disabled={position === total - 1}
          onClick={() => onNavigate(1)}
        >
          下一篇
          <SunIcon name="chevron-right" />
        </SwButton>
      </footer>
      {comments && (
        <CommentDialog
          key={answer.id}
          answer={answer}
          onClose={() => setComments(false)}
        />
      )}
    </Card>
  )
}
