import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import {
  AiComposer,
  type AiComposerCommand,
  type AiComposerHandle,
  type AiComposerProps,
  type AiComposerSubmitPayload,
} from '@sun-world/ai-composer'
import { Button, buttonVariants } from '@sun-world/base-ui/button'
import {
  Dialog,
  DialogClose,
  DialogTitle,
  DialogTrigger,
} from '@sun-world/base-ui/dialog'
import { Input } from '@sun-world/base-ui/input'
import { SunIcon } from '@sun-world/icons/react'
import { SunChatShell } from '@sun-world/ui/chat-shell'
import { SwButton } from '@sun-world/ui/sw-button'
import { SwDialogContent } from '@sun-world/ui/sw-dialog'
import { SwTooltip } from '@sun-world/ui/sw-tooltip'

import { AiMessageView } from './AiMessageView'
import { AiHistoryList } from './AiHistoryList'
import { AiProviderSettings } from './AiProviderSettings'
import { useConversationDraft } from './useConversationDraft'
import { useTranscriptScroll } from './useTranscriptScroll'
import type {
  AiHistoryControls,
  AiProviderDraft,
  AiRendererRegistry,
  AiRunState,
  AiUiConversation,
  AiUiMessage,
  AiUiProvider,
  AiUiProviderProfile,
} from './types'
import './ai-ui.css'

const suggestedPrompts = [
  {
    icon: 'file-text' as const,
    text: '总结最近的 Sun World 项目进展',
  },
  {
    icon: 'arrow-up-down' as const,
    text: '帮我分析一组数据并生成图表',
  },
  {
    icon: 'edit' as const,
    text: '把一段文字改写得更清晰',
  },
]

const sidebarRowLinkClass = buttonVariants({
  variant: 'ghost',
  className: 'sw-ai-sidebar-row',
})
export interface AiWorkspaceProps {
  conversations: AiUiConversation[]
  activeConversationId?: string
  messages: AiUiMessage[]
  runState: AiRunState
  providers?: AiUiProvider[]
  providerProfiles?: AiUiProviderProfile[]
  renderAnswerAction?: (message: AiUiMessage) => ReactNode
  historyNotice?: ReactNode
  historyControls?: AiHistoryControls
  modelNotice?: ReactNode
  maxFiles?: AiComposerProps['maxFiles']
  attachmentMode?: AiComposerProps['attachmentMode']
  onDownloadAttachment?: (messageId: string, index: number) => Promise<void>
  commands?: AiComposerCommand[]
  canSubmitWithoutModel?: AiComposerProps['canSubmitWithoutModel']
  composerModelControl?:
    | ReactNode
    | ((
        selection: Pick<AiComposerProps, 'models' | 'modelId' | 'onModelChange'>
      ) => ReactNode)
  renderers?: AiRendererRegistry
  sidebarNavigation?: ReactNode
  sidebarFooterActions?: ReactNode
  toolbarActions?: ReactNode
  railBrand?: ReactNode
  railFooter?: ReactNode
  sidebarWidth?: number
  onSidebarWidthChange?: (width: number) => void
  isAuthenticated?: boolean
  accountHref?: string
  accountLabel?: string
  onNewConversation: () => void
  onSelectConversation: (id: string) => void
  onSend: (payload: AiComposerSubmitPayload) => void | Promise<void>
  onStop: () => void
  onEditMessage: (messageId: string, content: string, modelId: string) => void
  onRegenerate: (messageId: string, modelId: string) => void
  onRetry?: () => void
  onFeedback: (messageId: string, value: 'like' | 'dislike' | 'none') => void
  onSaveProvider?: (draft: AiProviderDraft) => void | Promise<void>
}

export function AiWorkspace({
  conversations,
  activeConversationId,
  messages,
  runState,
  providers = [],
  providerProfiles = [],
  renderAnswerAction,
  historyNotice,
  historyControls,
  modelNotice,
  maxFiles,
  attachmentMode,
  onDownloadAttachment,
  commands = [],
  canSubmitWithoutModel,
  composerModelControl,
  renderers,
  sidebarNavigation,
  sidebarFooterActions,
  toolbarActions,
  railBrand,
  railFooter,
  sidebarWidth = 260,
  onSidebarWidthChange,
  isAuthenticated = false,
  accountHref = isAuthenticated ? '/me' : '/login',
  accountLabel = isAuthenticated ? '个人中心' : '登录',
  onNewConversation,
  onSelectConversation,
  onSend,
  onStop,
  onEditMessage,
  onRegenerate,
  onRetry,
  onFeedback,
  onSaveProvider,
}: AiWorkspaceProps) {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [isMobile, setIsMobile] = useState(false)
  const [searchOpen, setSearchOpen] = useState(!!historyControls?.query)
  const [localQuery, setLocalQuery] = useState('')
  const searchQuery = historyControls?.query ?? localQuery
  const setSearchQuery = historyControls?.onQueryChange ?? setLocalQuery
  const [pluginsOpen, setPluginsOpen] = useState(false)
  const [recentOpen, setRecentOpen] = useState(true)
  const [localNewestFirst, setLocalNewestFirst] = useState(true)
  const recentNewestFirst = historyControls?.newestFirst ?? localNewestFirst
  const setRecentNewestFirst =
    historyControls?.onNewestFirstChange ?? setLocalNewestFirst
  const recentSortLabel = recentNewestFirst
    ? '按最早会话排序'
    : '按最近会话排序'
  const draft = useConversationDraft(
    activeConversationId,
    messages,
    attachmentMode ? isAuthenticated : undefined
  )
  const composerRef = useRef<AiComposerHandle>(null)
  const { transcriptRef, onScroll, loadOlder } = useTranscriptScroll(
    activeConversationId,
    messages,
    runState.status,
    historyControls
  )
  const sidebarRef = useRef<HTMLDivElement>(null)
  const railOpenRef = useRef<HTMLButtonElement>(null)
  const closeSidebarRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const recentRef = useRef<HTMLButtonElement>(null)
  const defaultProfile = providerProfiles.find((profile) => profile.isDefault)
  const enabledProviders = useMemo(
    () => providers.filter((provider) => provider.isEnabled !== false),
    [providers]
  )
  const defaultProvider =
    enabledProviders.find((provider) => provider.isDefault) ??
    enabledProviders[0]
  const defaultModelId = defaultProfile
    ? `profile:${defaultProfile.id}`
    : defaultProvider?.id
      ? `model:${defaultProvider.id}`
      : ''
  const [chosenModelId, setChosenModelId] = useState('')
  const [currentSidebarWidth, setCurrentSidebarWidth] = useState(sidebarWidth)
  const drag = useRef<{
    pointerId: number
    startX: number
    startWidth: number
  } | null>(null)
  const pendingSidebarWidth = useRef<number | null>(null)
  const resizeFrame = useRef<number | null>(null)

  useEffect(() => setCurrentSidebarWidth(sidebarWidth), [sidebarWidth])

  useEffect(
    () => () => {
      if (resizeFrame.current !== null) {
        cancelAnimationFrame(resizeFrame.current)
      }
      resizeFrame.current = null
      pendingSidebarWidth.current = null
    },
    []
  )

  const composerModels = useMemo(
    () => [
      ...providerProfiles.map((profile) => ({
        id: `profile:${profile.id}`,
        label: profile.model,
        description: profile.name,
        group: '已保存模型',
      })),
      ...enabledProviders.map((provider) => ({
        id: `model:${provider.id}`,
        label: provider.defaultModel ?? provider.name,
        description: provider.name,
        group: '服务默认模型',
      })),
    ],
    [enabledProviders, providerProfiles]
  )

  // A late catalog or profile response must not replace an explicit choice.
  const selectedModelId = composerModels.some(
    (model) => model.id === chosenModelId
  )
    ? chosenModelId
    : defaultModelId || composerModels[0]?.id || ''

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(max-width: 768px)')
    const sync = () => {
      setIsMobile(query.matches)
      if (query.matches) setSidebarOpen(false)
    }
    sync()
    query.addEventListener?.('change', sync)
    return () => query.removeEventListener?.('change', sync)
  }, [])

  useEffect(() => {
    if (!sidebarOpen) return
    if (searchOpen) {
      queueMicrotask(() => searchRef.current?.focus())
      return
    }
    if (isMobile) queueMicrotask(() => closeSidebarRef.current?.focus())
  }, [isMobile, searchOpen, sidebarOpen])

  useEffect(() => {
    const sidebar = sidebarRef.current
    if (!sidebar || !isMobile || !sidebarOpen || pluginsOpen) return
    // A portalled menu or dialog owns Escape even while focus is moving
    // between its trigger and the overlay.
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        sidebar.ownerDocument.querySelector(
          ':is([role="dialog"], [role="menu"]):not([data-closed])'
        ) ||
        sidebar.querySelector('[aria-haspopup="menu"][aria-expanded="true"]')
      )
        return
      if (event.key === 'Escape') {
        event.preventDefault()
        setSidebarOpen(false)
        queueMicrotask(() => railOpenRef.current?.focus())
        return
      }
      if (event.key !== 'Tab') return
      const focusable = Array.from(
        sidebarRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      )
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    sidebar.addEventListener('keydown', handleKeyDown)
    return () => sidebar.removeEventListener('keydown', handleKeyDown)
  }, [isMobile, pluginsOpen, sidebarOpen])

  const controlled = !!historyControls
  const visibleConversations = useMemo(() => {
    if (controlled) return conversations
    const normalizedQuery = searchQuery.trim().toLocaleLowerCase()
    const conversationsWithContent = conversations.filter(
      (conversation) =>
        !(
          conversation.id === activeConversationId &&
          messages.length === 0 &&
          conversation.title === '新对话'
        )
    )
    const filtered = normalizedQuery
      ? conversationsWithContent.filter((conversation) =>
          conversation.title.toLocaleLowerCase().includes(normalizedQuery)
        )
      : conversationsWithContent
    return recentNewestFirst ? filtered : [...filtered].reverse()
  }, [
    activeConversationId,
    conversations,
    controlled,
    messages.length,
    recentNewestFirst,
    searchQuery,
  ])

  const resizeSidebar = (width: number) => {
    const next = Math.min(420, Math.max(224, Math.round(width)))
    setCurrentSidebarWidth(next)
    onSidebarWidthChange?.(next)
  }

  const startResize = (event: PointerEvent<HTMLDivElement>) => {
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: currentSidebarWidth,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const continueResize = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return
    pendingSidebarWidth.current =
      drag.current.startWidth + event.clientX - drag.current.startX
    if (resizeFrame.current !== null) return
    resizeFrame.current = requestAnimationFrame(() => {
      resizeFrame.current = null
      const width = pendingSidebarWidth.current
      pendingSidebarWidth.current = null
      if (width !== null) resizeSidebar(width)
    })
  }

  const finishResize = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    drag.current = null
  }

  const resizeWithKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    resizeSidebar(currentSidebarWidth + (event.key === 'ArrowLeft' ? -16 : 16))
  }

  const closeSidebar = useCallback(() => {
    setPluginsOpen(false)
    setSidebarOpen(false)
    queueMicrotask(() => railOpenRef.current?.focus())
  }, [])

  const openSidebar = () => setSidebarOpen(true)

  const openSearch = () => {
    setSearchOpen(true)
    setSidebarOpen(true)
  }

  const openRecent = () => {
    if (historyControls?.archived) historyControls.onArchivedChange(false)
    setRecentOpen(true)
    setSidebarOpen(true)
    queueMicrotask(() => recentRef.current?.focus())
  }

  const startFreshConversation = () => {
    onNewConversation()
    if (
      !activeConversationId ||
      (activeConversationId.startsWith('chat-local-') && !messages.length)
    )
      composerRef.current?.reset()
    if (isMobile) setSidebarOpen(false)
    queueMicrotask(() => composerRef.current?.focus())
  }

  const selectConversation = useCallback(
    (id: string) => {
      onSelectConversation(id)
      if (isMobile) closeSidebar()
    },
    [closeSidebar, isMobile, onSelectConversation]
  )

  const renderComposer = () => (
    <>
      {(draft.error || draft.hasAlternate) && (
        <div className={draft.error ? 'sw-ai-error' : 'mb-2'}>
          {draft.error && <p role="alert">{draft.error}</p>}
          {draft.hasAlternate && (
            <SwButton
              variant="outline"
              disabled={draft.pending || runState.status === 'running'}
              onClick={draft.swap}
            >
              {draft.error ? '找回发送失败的问题' : '切换草稿'}
            </SwButton>
          )}
        </div>
      )}
      <AiComposer
        key={draft.editorKey}
        ref={composerRef}
        variant="chat"
        layout={messages.length ? 'stacked' : 'auto'}
        value={draft.value}
        onValueChange={draft.onValueChange}
        placeholder="询问 Sun World AI"
        loading={runState.status === 'running' || draft.pending}
        maxFiles={attachmentMode && !isAuthenticated ? 0 : maxFiles}
        attachmentMode={attachmentMode}
        files={attachmentMode ? draft.files : undefined}
        onFilesChange={attachmentMode ? draft.onFilesChange : undefined}
        models={composerModels}
        modelId={selectedModelId}
        onModelChange={setChosenModelId}
        modelControl={
          typeof composerModelControl === 'function'
            ? composerModelControl({
                models: composerModels,
                modelId: selectedModelId,
                onModelChange: setChosenModelId,
              })
            : composerModelControl
        }
        commands={commands}
        canSubmitWithoutModel={canSubmitWithoutModel}
        onSubmit={
          attachmentMode ? (payload) => draft.send(payload, onSend) : onSend
        }
        onCancel={onStop}
      />
    </>
  )

  const renderError = () =>
    runState.status === 'error' ? (
      <div className="sw-ai-error" role="alert">
        <p>{runState.message}</p>
        {runState.retryable ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (runState.retryDraft && onRetry) {
                void draft.send(runState.retryDraft, () => onRetry(), true)
              } else onRetry?.()
            }}
            disabled={!onRetry || historyControls?.disabled}
          >
            重试
          </Button>
        ) : null}
      </div>
    ) : null

  return (
    <SunChatShell
      ariaLabel="Sun World AI 工作区"
      sidebarWidth={currentSidebarWidth}
      railWidth={52}
      sidebarCollapsed={!sidebarOpen}
      floating={
        sidebarOpen ? (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="sw-ai-sidebar-scrim"
            aria-label="关闭对话列表遮罩"
            onClick={closeSidebar}
          />
        ) : null
      }
      rail={
        <div className="sw-ai-rail" aria-label="收起的对话导航">
          <SwTooltip content="打开对话列表" side="right" disabled={isMobile}>
            <Button
              ref={railOpenRef}
              type="button"
              size="icon-lg"
              variant="ghost"
              className="sw-ai-rail-brand"
              aria-label="打开对话列表"
              aria-expanded={sidebarOpen}
              aria-controls="sw-ai-sidebar"
              onClick={openSidebar}
            >
              {railBrand ?? <SunIcon name="panel-left-open" />}
            </Button>
          </SwTooltip>
          <SwTooltip content="新聊天" side="right">
            <Button
              type="button"
              size="icon-lg"
              variant="ghost"
              aria-label="新聊天"
              onClick={startFreshConversation}
            >
              <SunIcon name="edit" />
            </Button>
          </SwTooltip>
          <SwTooltip content="搜索聊天" side="right">
            <Button
              type="button"
              size="icon-lg"
              variant="ghost"
              aria-label="搜索聊天"
              onClick={openSearch}
            >
              <SunIcon name="search" />
            </Button>
          </SwTooltip>
          <SwTooltip content="最近聊天" side="right">
            <Button
              type="button"
              size="icon-lg"
              variant="ghost"
              aria-label="最近聊天"
              onClick={openRecent}
            >
              <SunIcon name="message-circle" />
            </Button>
          </SwTooltip>
          <div className="sw-ai-rail-footer">
            {railFooter ?? (
              <SwTooltip content={accountLabel} side="right">
                <a
                  className="sw-ai-rail-account"
                  href={accountHref}
                  aria-label={accountLabel}
                >
                  <SunIcon name="user" />
                </a>
              </SwTooltip>
            )}
          </div>
        </div>
      }
      sidebar={
        <div ref={sidebarRef} id="sw-ai-sidebar" className="sw-ai-sidebar">
          <div className="sw-ai-sidebar-head">
            <a className="sw-ai-sidebar-brand" href="/home">
              Sun World
            </a>
            <SwTooltip content="搜索聊天" side="bottom">
              <Button
                type="button"
                size="icon-lg"
                variant="ghost"
                aria-label="搜索聊天"
                aria-expanded={searchOpen}
                onClick={() => {
                  if (searchOpen && historyControls?.query) setSearchQuery('')
                  setSearchOpen((value) => !value)
                  queueMicrotask(() => searchRef.current?.focus())
                }}
              >
                <SunIcon name="search" />
              </Button>
            </SwTooltip>
            <SwTooltip content="收起对话列表" side="bottom" disabled={isMobile}>
              <Button
                ref={closeSidebarRef}
                type="button"
                size="icon-lg"
                variant="ghost"
                aria-label="收起对话列表"
                aria-expanded={sidebarOpen}
                aria-controls="sw-ai-sidebar"
                onClick={closeSidebar}
              >
                <SunIcon name="panel-left" />
              </Button>
            </SwTooltip>
          </div>

          {searchOpen ? (
            <div className="sw-ai-sidebar-search">
              <SunIcon name="search" size="sm" />
              <Input
                ref={searchRef}
                type="search"
                value={searchQuery}
                aria-label="搜索聊天"
                placeholder="搜索聊天"
                onChange={(event) => setSearchQuery(event.target.value)}
              />
              {searchQuery ? (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="清空搜索"
                  onClick={() => {
                    setSearchQuery('')
                    searchRef.current?.focus()
                  }}
                >
                  <SunIcon name="x" size="xs" />
                </Button>
              ) : null}
            </div>
          ) : null}

          <nav className="sw-ai-sidebar-nav" aria-label="主要功能">
            <Button
              type="button"
              variant="ghost"
              className="sw-ai-sidebar-row sw-ai-sidebar-row--active"
              onClick={startFreshConversation}
            >
              <SunIcon name="edit" />
              <span>新聊天</span>
            </Button>
            <a className={sidebarRowLinkClass} href="/home">
              <SunIcon name="file-text" />
              <span>博客文章</span>
            </a>
            <a className={sidebarRowLinkClass} href="/canvas?view=projects">
              <SunIcon name="frame" />
              <span>项目</span>
            </a>
            <a className={sidebarRowLinkClass} href="/keep">
              <SunIcon name="calendar" />
              <span>已安排</span>
            </a>
            <Dialog open={pluginsOpen} onOpenChange={setPluginsOpen}>
              <DialogTrigger
                render={
                  <SwButton variant="ghost" className="sw-ai-sidebar-row" />
                }
              >
                <SunIcon name="settings" />
                <span>插件</span>
              </DialogTrigger>
              <SwDialogContent
                className="sw-ai-plugin-dialog"
                showCloseButton={false}
                finalFocus={() => (sidebarOpen ? true : railOpenRef.current)}
              >
                <div className="sw-ai-plugin-dialog-header">
                  <DialogTitle>插件设置</DialogTitle>
                  <DialogClose
                    render={
                      <SwButton
                        variant="ghost"
                        size="icon-sm"
                        aria-label="关闭插件设置"
                      />
                    }
                  >
                    <SunIcon name="x" size="sm" />
                  </DialogClose>
                </div>
                <div className="sw-ai-plugin-options">
                  {toolbarActions}
                  <AiProviderSettings
                    providers={enabledProviders}
                    profiles={providerProfiles}
                    notice={modelNotice}
                    onSave={onSaveProvider}
                  />
                </div>
              </SwDialogContent>
            </Dialog>
            {sidebarNavigation}
          </nav>

          <section className="sw-ai-sidebar-recents" aria-label="对话历史">
            <div className="sw-ai-sidebar-section-head">
              <SwButton
                ref={recentRef}
                type="button"
                variant="ghost"
                className="sw-ai-recents-toggle"
                aria-expanded={controlled ? undefined : recentOpen}
                aria-pressed={
                  historyControls ? !historyControls.archived : undefined
                }
                onClick={() => {
                  if (!historyControls) setRecentOpen((value) => !value)
                  else if (historyControls.archived)
                    historyControls.onArchivedChange(false)
                }}
              >
                最近
              </SwButton>
              {historyControls && (
                <SwButton
                  type="button"
                  variant="ghost"
                  className="sw-ai-recents-toggle"
                  aria-pressed={historyControls.archived}
                  onClick={() => {
                    if (!historyControls.archived)
                      historyControls.onArchivedChange(true)
                  }}
                >
                  已归档
                </SwButton>
              )}
              <SwTooltip content={recentSortLabel}>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={recentSortLabel}
                  aria-pressed={!recentNewestFirst}
                  onClick={() => setRecentNewestFirst(!recentNewestFirst)}
                >
                  <SunIcon name="arrow-up-down" size="xs" />
                </Button>
              </SwTooltip>
            </div>
            {recentOpen || controlled ? (
              <AiHistoryList
                controls={historyControls}
                recentRef={recentRef}
                conversations={visibleConversations}
                activeId={activeConversationId}
                query={searchQuery}
                notice={historyNotice}
                onSelect={selectConversation}
                onDeleted={draft.discard}
              />
            ) : null}
          </section>

          <footer className="sw-ai-sidebar-account">
            <a href={accountHref}>
              <span className="sw-ai-account-avatar" aria-hidden="true">
                <SunIcon name="user" size="sm" />
              </span>
              <span className="sw-ai-account-copy">
                <strong>{accountLabel}</strong>
                <small>{isAuthenticated ? '已登录' : '登录后同步聊天'}</small>
              </span>
              <SunIcon name="settings" size="sm" />
            </a>
            {sidebarFooterActions}
          </footer>

          <div
            className="sw-ai-sidebar-resizer"
            role="separator"
            aria-label="调整对话列表宽度"
            aria-orientation="vertical"
            aria-valuemin={224}
            aria-valuemax={420}
            aria-valuenow={currentSidebarWidth}
            tabIndex={isMobile ? -1 : 0}
            onPointerDown={startResize}
            onPointerMove={continueResize}
            onPointerUp={finishResize}
            onPointerCancel={finishResize}
            onKeyDown={resizeWithKeyboard}
          />
        </div>
      }
    >
      <main
        className="sw-ai-workspace"
        inert={isMobile && sidebarOpen ? true : undefined}
      >
        <header className="sw-ai-toolbar">
          <SwTooltip content="开始新对话" side="bottom">
            <Button
              type="button"
              size="icon-lg"
              variant="ghost"
              className="sw-ai-new-chat-top"
              aria-label="开始新对话"
              onClick={startFreshConversation}
            >
              <SunIcon name="message-circle" />
            </Button>
          </SwTooltip>
        </header>

        {messages.length === 0 ? (
          <section className="sw-ai-home" aria-labelledby="sw-ai-home-title">
            <div className="sw-ai-home-inner sw-ai-centered">
              <h1 id="sw-ai-home-title">今天有什么计划？</h1>
              <div className="sw-ai-home-composer">{renderComposer()}</div>
              {modelNotice}
              <div className="sw-ai-suggestions" aria-label="建议问题">
                {suggestedPrompts.map((suggestion) => (
                  <Button
                    key={suggestion.text}
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      composerRef.current?.setQuestion(suggestion.text)
                    }
                  >
                    <SunIcon name={suggestion.icon} />
                    <span>{suggestion.text}</span>
                  </Button>
                ))}
              </div>
              {renderError()}
            </div>
          </section>
        ) : (
          <>
            <section
              ref={transcriptRef}
              className="sw-ai-transcript"
              aria-live="polite"
              onScroll={onScroll}
            >
              <div className="sw-ai-transcript-inner sw-ai-centered">
                {historyControls &&
                  (historyControls.hasOlder ||
                    historyControls.olderError ||
                    historyControls.loadingOlder) && (
                    <div className="sw-ai-older-messages">
                      {historyControls.olderError && (
                        <p role="alert">{historyControls.olderError}</p>
                      )}
                      <SwButton
                        type="button"
                        variant="outline"
                        size="sm"
                        loading={historyControls.loadingOlder}
                        disabled={historyControls.disabled}
                        onClick={loadOlder}
                      >
                        {historyControls.loadingOlder
                          ? '正在加载…'
                          : historyControls.olderError
                            ? '重试加载更早的消息'
                            : '加载更早的消息'}
                      </SwButton>
                    </div>
                  )}
                {messages.map((message) => (
                  <AiMessageView
                    key={message.renderKey ?? message.id}
                    message={message}
                    busy={
                      runState.status === 'running' || historyControls?.disabled
                    }
                    renderers={renderers}
                    onEdit={(id, content) =>
                      onEditMessage(id, content, selectedModelId)
                    }
                    onRegenerate={(id) => onRegenerate(id, selectedModelId)}
                    onFeedback={onFeedback}
                    onDownloadAttachment={onDownloadAttachment}
                    answerAction={
                      message.role === 'assistant' &&
                      message.status === 'completed'
                        ? renderAnswerAction?.(message)
                        : null
                    }
                  />
                ))}
                {renderError()}
              </div>
            </section>
            <div className="sw-ai-composer-wrap">
              {modelNotice}
              {renderComposer()}
              <small>AI 可能会出错，请核对重要信息。</small>
            </div>
          </>
        )}
      </main>
    </SunChatShell>
  )
}
