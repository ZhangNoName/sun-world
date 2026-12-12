import { AiWorkspace } from '@sun-world/ai-ui'
import { SwButton } from '@sun-world/ui/sw-button'

import { hasAdminRole } from '@/modules/admin/access'
import { SaveAnswerDraft } from '../components/SaveAnswerDraft'
import { useAuthStore } from '@/store/auth'
import { ThemeSwitch } from '@/components/ThemeSwitch'
import { AiCapabilitySettings } from '../components/AiCapabilitySettings'
import { AiModelControl } from '../components/AiModelControl'
import { AiMcpSettings } from '../components/AiMcpSettings'
import { AiWorkspaceTools } from '../components/AiWorkspaceTools'
import { useAiChat } from '../composables/useAiChat'
import { attachmentMode } from '../attachments'
import { downloadChatFile } from '../api'
import type { WorkspaceLoad } from '../composables/useAiWorkspaceData'
import { canSubmitWithoutModel, composerCommands } from '../composer-commands'
import './ai.css'

export function AigcPage() {
  const workspaceKey = useAuthStore(
    (state) => `${state.sessionRevision}:${state.user?.id ?? 'guest'}`
  )
  return <AccountChatWorkspace key={workspaceKey} />
}

function AccountChatWorkspace() {
  const chat = useAiChat()
  const author = useAuthStore((state) =>
    state.status === 'authenticated' && hasAdminRole(state.user)
      ? state.user
      : null
  )

  const controls = chat.historyControls
  const query = controls?.query.trim().toLocaleLowerCase() ?? ''
  // Logged-in results are already filtered and ordered on the server. Only
  // unsent local rows need filtering in the browser.
  const rows = controls
    ? chat.conversations.filter(
        (item) =>
          !item.id.startsWith('chat-local-') ||
          (!controls.archived &&
            item.title !== '新对话' &&
            item.title.toLocaleLowerCase().includes(query))
      )
    : chat.conversations

  return (
    <AiWorkspace
      historyControls={controls}
      conversations={rows}
      activeConversationId={chat.activeConversationId}
      messages={chat.messages}
      runState={chat.runState}
      providers={chat.providers}
      providerProfiles={chat.providerProfiles}
      maxFiles={chat.isAuthenticated ? 3 : 0}
      attachmentMode={(id: string) =>
        attachmentMode(id, chat.providers, chat.providerProfiles)
      }
      onDownloadAttachment={async (id, index) => {
        const file = chat.messages.find((m) => m.id === id)?.attachments?.[
          index
        ]
        if (!file || !chat.isAuthenticated) throw new Error()
        await downloadChatFile(id, index, file.filename)
      }}
      renderAnswerAction={
        author && chat.isAuthenticated && chat.accountKey === author.id
          ? (message) => (
              <SaveAnswerDraft
                key={message.id}
                message={message}
                author={author.name}
              />
            )
          : undefined
      }
      historyNotice={
        controls?.hasMore && controls.loading
          ? null
          : loadNotice(chat.historyLoad, '对话历史')
      }
      modelNotice={
        <>
          {loadNotice(chat.providerLoad, '公共模型')}
          {loadNotice(chat.profileLoad, '个人模型')}
        </>
      }
      composerModelControl={(selection) =>
        selection.models.length ? (
          <AiModelControl
            {...selection}
            reasoning={
              chat.isAuthenticated
                ? undefined
                : {
                    effort: chat.reasoningEffort,
                    onEffortChange: chat.setReasoningEffort,
                  }
            }
          />
        ) : undefined
      }
      commands={
        chat.metaphysics === 'available'
          ? composerCommands
          : composerCommands.filter((command) => command.id !== 'metaphysics')
      }
      canSubmitWithoutModel={canSubmitWithoutModel}
      isAuthenticated={chat.isAuthenticated}
      accountHref={chat.isAuthenticated ? '/me' : '/login'}
      accountLabel={chat.isAuthenticated ? '个人中心' : '登录'}
      railBrand={
        <img src="/logo.svg" alt="" width={22} height={22} aria-hidden="true" />
      }
      sidebarNavigation={<AiWorkspaceTools presentation="sidebar" />}
      sidebarFooterActions={<ThemeSwitch />}
      railFooter={
        <>
          <AiWorkspaceTools presentation="rail" />
          <ThemeSwitch />
        </>
      }
      toolbarActions={
        <>
          <AiCapabilitySettings
            isAuthenticated={chat.isAuthenticated}
            status={chat.capabilityStatus}
            error={chat.capabilityError}
            personas={chat.personas}
            skills={chat.skills}
            selectedPersonaId={chat.selectedPersonaId}
            selectedSkillIds={chat.selectedSkillIds}
            onSelectPersona={chat.selectPersona}
            onToggleSkill={chat.toggleSkill}
            onRefresh={chat.refreshCapabilities}
            onSavePersona={chat.savePersona}
            onDeletePersona={chat.removePersona}
            onSaveSkill={chat.saveSkill}
            onDeleteSkill={chat.removeSkill}
          />
          <AiMcpSettings
            isAuthenticated={chat.isAuthenticated}
            accountKey={chat.accountKey}
          />
        </>
      }
      onNewConversation={chat.startConversation}
      onSelectConversation={chat.selectConversation}
      onSend={chat.sendMessage}
      onStop={chat.stop}
      onEditMessage={chat.editMessage}
      onRegenerate={chat.regenerate}
      onRetry={chat.retryLast}
      onFeedback={chat.setFeedback}
      onSaveProvider={chat.saveProvider}
    />
  )
}

function loadNotice(load: WorkspaceLoad, label: string) {
  if (load.status === 'ready') return null
  if (load.status === 'loading') return <p role="status">正在加载{label}…</p>
  return (
    <div role="alert">
      {label}加载失败
      <SwButton
        type="button"
        variant="ghost"
        size="sm"
        aria-label={`重新加载${label}`}
        onClick={load.retry}
      >
        重试
      </SwButton>
    </div>
  )
}

export default AigcPage
