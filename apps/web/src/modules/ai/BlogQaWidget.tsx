import { lazy, Suspense, useState } from 'react'
import { matchPath, useLocation } from 'react-router'

import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@sun-world/base-ui/dialog'
import { SunIcon } from '@sun-world/icons/react'
import { SwButton } from '@sun-world/ui/sw-button'
import { SwDialogContent } from '@sun-world/ui/sw-dialog'

import './blog-qa-widget.css'

const BlogQaPanel = lazy(() => import('./components/BlogQaPanel'))

function ChatIcon() {
  return (
    <span className="blog-qa-symbol" aria-hidden="true">
      <SunIcon name="message-circle" />
      <SunIcon name="more-horizontal" size={14} />
    </span>
  )
}

export function BlogQaWidget() {
  const { pathname, key } = useLocation()
  const linked = Boolean(matchPath('/aigc/blog-qa', pathname))
  const hasLauncher = ['/', '/home', '/blog/:id?', '/aigc'].some((path) =>
    matchPath(path, pathname)
  )
  if (!linked && !hasLauncher) return null
  return <BlogQaLauncher key={linked ? key : pathname} initiallyOpen={linked} />
}

function BlogQaLauncher({ initiallyOpen }: { initiallyOpen: boolean }) {
  const [view, setView] = useState<'idle' | 'closed' | 'compact' | 'expanded'>(
    initiallyOpen ? 'compact' : 'idle'
  )
  const expanded = view === 'expanded'
  const open = expanded || view === 'compact'
  const resizeLabel = expanded ? '还原到右下角' : '放大并居中'
  const label = open ? '收起博客问答' : '问问博客'
  return (
    <Dialog
      modal={expanded}
      open={open}
      onOpenChange={(next) => setView(next ? 'compact' : 'closed')}
    >
      <DialogTrigger
        render={<SwButton className="blog-qa-trigger" size="icon" />}
        className={expanded ? 'invisible' : undefined}
        aria-label={label}
        title={label}
      >
        {open ? <SunIcon name="chevron-down" /> : <ChatIcon />}
      </DialogTrigger>
      {view !== 'idle' && (
        <SwDialogContent
          forceMount
          initialFocus={(interaction) => interaction === 'keyboard'}
          showCloseButton={false}
          overlayClassName={expanded ? 'bg-black/30' : 'hidden'}
          className="blog-qa-panel"
          data-view={view}
        >
          <header className="blog-qa-header">
            <ChatIcon />
            <div>
              <DialogTitle>问问博客</DialogTitle>
              <DialogDescription>
                从本站公开文章中查找答案和出处
              </DialogDescription>
            </div>
            <SwButton
              type="button"
              variant="ghost"
              size="icon"
              title={resizeLabel}
              aria-label={resizeLabel}
              onClick={() => setView(expanded ? 'compact' : 'expanded')}
            >
              <SunIcon name={expanded ? 'minimize' : 'maximize'} />
            </SwButton>
            <DialogClose
              aria-label="关闭博客问答"
              render={<SwButton variant="ghost" size="icon" />}
            >
              <SunIcon name="x" />
            </DialogClose>
          </header>
          <Suspense fallback={<p role="status">正在加载问答…</p>}>
            <BlogQaPanel />
          </Suspense>
        </SwDialogContent>
      )}
    </Dialog>
  )
}
