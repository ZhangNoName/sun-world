import { Link } from 'react-router'
import { SunIcon } from '@sun-world/icons/react'
import { Badge } from '@sun-world/ui/tag'

import type { BlogCardProps } from '../types'

export function BlogCard(props: BlogCardProps) {
  return (
    <Link
      className="z-blog-card"
      to={`/blog/${encodeURIComponent(props.id)}`}
      aria-label={props.title}
      onKeyDown={(event) => {
        if (event.key !== ' ') return
        event.preventDefault()
        event.currentTarget.click()
      }}
    >
      <div className="blog-meta z-blog-card__meta">
        <span>
          <SunIcon name="calendar" size={16} />
          {props.lastUpdateTime}
        </span>
        <span>{props.viewNum ?? 0} 次阅读</span>
        <span>
          <SunIcon name="file-text" size={16} />
          {props.byteNum || '—'} 字
        </span>
      </div>
      <h2 className="z-blog-card__title">{props.title}</h2>
      <p className="z-blog-card__excerpt">{props.abstract}</p>
      <div className="blog-tags">
        {props.tags.map((tag) => (
          <Badge key={tag}>{tag}</Badge>
        ))}
      </div>
    </Link>
  )
}
