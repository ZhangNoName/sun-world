import { Card } from '@sun-world/base-ui/card'
import { SunIcon } from '@sun-world/icons/react'
import { SwButton } from '@sun-world/ui/sw-button'
import { type Answer, count } from './api'
import { AuthorAvatar } from './AuthorAvatar'

type Props = {
  answers: Answer[]
  onRead: () => void
}

export function QuestionCard({ answers, onRead }: Props) {
  const first = answers[0]
  const fetched = answers.reduce(
    (latest, a) => Math.max(latest, a.fetched),
    first.fetched
  )
  return (
    <Card
      className="entry"
      role="article"
      aria-labelledby={'title-' + first.question}
    >
      <h2 id={'title-' + first.question}>{first.title}</h2>
      {first.content && (
        <p className="answer-preview line-clamp-2 wrap-anywhere">
          <strong className="mr-2">{first.author || '未知作者'}</strong>
          {first.content.slice(0, 360).replace(/\s+/g, ' ').trim()}
        </p>
      )}
      <div className="entry-actions">
        <span className="flex -space-x-2">
          {answers.slice(0, 3).map((a) => (
            <AuthorAvatar key={a.id} name={a.author || '未知作者'} />
          ))}
        </span>
        <span>{count(answers.length)} 条回答</span>
        <span className="saved-date">
          保存于 {new Date(fetched).toLocaleDateString('zh-CN')}
        </span>
        <SwButton
          variant="link"
          size="sm"
          className="entry-link ml-auto -mr-2"
          aria-label={'查看回答，' + first.title}
          id={'question-' + first.question}
          onClick={onRead}
        >
          查看回答
          <SunIcon name="chevron-right" />
        </SwButton>
      </div>
    </Card>
  )
}
