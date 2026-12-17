import { useState } from 'react'
import { Card } from '@sun-world/base-ui/card'
import { SunIcon } from '@sun-world/icons/react'
import { SwButton } from '@sun-world/ui/sw-button'
import { SwTooltip } from '@sun-world/ui/sw-tooltip'
import { type Answer, count } from './api'
import { AuthorAvatar } from './AuthorAvatar'
import { CommentDialog } from './ReaderDialogs'

type Props = {
  answer: Answer
  saving: boolean
  onFavorite: () => void
  onRead: () => void
}

export function AnswerCard({ answer, saving, onFavorite, onRead }: Props) {
  const [comments, setComments] = useState(false)
  const name = answer.author || '未知作者'
  const bookmark = answer.favorite ? '取消收藏' : '收藏'
  return (
    <Card className="entry" role="article" aria-label={name + '的回答'}>
      <div className="flex items-center gap-3">
        <AuthorAvatar name={name} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate">{name}</h2>
          <span className="block truncate text-xs text-muted-foreground">
            {answer.time?.replace(/于(?=\d)/, '于 ')}
          </span>
        </div>
        <SwTooltip content={bookmark}>
          <SwButton
            variant="ghost"
            size="icon"
            className="relative z-10 -mr-2 text-muted-foreground aria-pressed:text-primary"
            aria-label={bookmark + name + '的回答'}
            aria-pressed={!!answer.favorite}
            disabled={saving}
            onClick={onFavorite}
          >
            <SunIcon
              name="star"
              className="size-5"
              fill={answer.favorite ? 'currentColor' : 'none'}
            />
          </SwButton>
        </SwTooltip>
      </div>
      <p className="answer-preview line-clamp-3 wrap-anywhere">
        {answer.content.slice(0, 600).replace(/\s+/g, ' ').trim() ||
          '暂无文本，请查看原文'}
      </p>
      <div className="entry-actions">
        <span className="flex items-center gap-1.5">
          <SunIcon name="thumbs-up" size={16} />
          <span className="sr-only">赞同</span>
          {count(answer.votes)}
        </span>
        <SwButton
          variant="ghost"
          size="sm"
          className="relative z-10"
          aria-label={name + '的回答评论'}
          aria-haspopup="dialog"
          onClick={() => setComments(true)}
        >
          <SunIcon name="message-circle" />
          {answer.comments == null ? '评论' : count(answer.comments)}
        </SwButton>
        <SwButton
          variant="link"
          size="sm"
          className="entry-link ml-auto -mr-2"
          aria-label={'阅读' + name + '的回答'}
          id={'answer-' + answer.id}
          onClick={onRead}
        >
          阅读全文
          <SunIcon name="chevron-right" />
        </SwButton>
      </div>
      {comments && (
        <CommentDialog answer={answer} onClose={() => setComments(false)} />
      )}
    </Card>
  )
}
