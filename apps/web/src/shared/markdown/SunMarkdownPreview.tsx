import { Children, createElement, useEffect, useMemo, useRef } from 'react'
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown'
import type { HTMLAttributes } from 'react'
import remarkGfm from 'remark-gfm'
import rehypeSlug from 'rehype-slug'
import rehypeSanitize from 'rehype-sanitize'
import rehypePrism from 'rehype-prism-plus/common'
import { refractor } from 'refractor'
import nginx from 'refractor/nginx'
import tsx from 'refractor/tsx'

import { Table } from '@sun-world/base-ui/table'

import {
  buildHeadingTree,
  headingIdSuffix,
  indexMarkdownHeadings,
} from './heading-tree'
import type { SunMarkdownHeading } from './types'

// The editor and reader share the common grammar set. These additional
// languages occur in the site's component examples and deployment notes.
refractor.register(nginx)
refractor.register(tsx)

export interface SunMarkdownPreviewProps {
  content: string
  imageSource?: (src: string) => string
  onCatalog?: (headings: SunMarkdownHeading[]) => void
  onRendered?: (html: string) => void
  className?: string
}

export function SunMarkdownPreview({
  content,
  imageSource,
  onCatalog,
  onRendered,
  className,
}: SunMarkdownPreviewProps) {
  const container = useRef<HTMLDivElement>(null)
  const tree = useMemo(() => buildHeadingTree(content), [content])
  const headings = useMemo(() => indexMarkdownHeadings(content), [content])
  const components = useMemo<Components>(() => {
    const heading = (tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6') =>
      function MarkdownHeading({
        children,
        node,
        ...props
      }: HTMLAttributes<HTMLHeadingElement> & ExtraProps) {
        const line = node?.position?.start.line
        const id = line ? headings.get(line)?.id : undefined
        const label = Children.toArray(children)
        const last = label.at(-1)
        if (typeof last === 'string') {
          label[label.length - 1] = last.replace(headingIdSuffix, '')
        }
        return createElement(tag, { ...props, id: id ?? props.id }, label)
      }
    return {
      h1: heading('h1'),
      h2: heading('h2'),
      h3: heading('h3'),
      h4: heading('h4'),
      h5: heading('h5'),
      h6: heading('h6'),
      img: ({ src, alt, title }) => (
        <img
          src={
            typeof src === 'string' && src
              ? (imageSource?.(src) ?? src)
              : undefined
          }
          alt={alt ?? ''}
          title={title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
        />
      ),
      table: ({ children, node: _node, ...props }) => (
        <div className="sun-markdown-table">
          <Table {...props}>{children}</Table>
        </div>
      ),
    }
  }, [headings, imageSource])

  useEffect(() => {
    onCatalog?.(tree)
  }, [onCatalog, tree])
  useEffect(() => {
    onRendered?.(container.current?.innerHTML ?? '')
  }, [content, onRendered, imageSource])

  return (
    <div ref={container} className={`sun-markdown-preview ${className ?? ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[
          rehypeSlug,
          rehypeSanitize,
          [rehypePrism, { ignoreMissing: true }],
        ]}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}

export default SunMarkdownPreview
