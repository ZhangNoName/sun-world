import type { AiComposerSubmitPayload } from '@sun-world/ai-composer'
import type { AiContentBlock, AiJsonValue } from '@sun-world/contracts'
import type { ReactNode } from 'react'

export interface AiUiConversation {
  id: string
  title: string
  updatedAt?: string
}

export interface AiHistoryControls {
  query: string
  onQueryChange: (query: string) => void
  newestFirst: boolean
  onNewestFirstChange: (newestFirst: boolean) => void
  archived: boolean
  onArchivedChange: (archived: boolean) => void
  hasMore: boolean
  loading: boolean
  onLoadMore: () => void
  canManage?: (id: string) => boolean
  onExport?: (id: string, signal: AbortSignal) => Promise<void>
  onManage: (
    id: string,
    action: 'rename' | 'archive' | 'restore' | 'delete',
    title?: string
  ) => Promise<void>
  hasOlder: boolean
  loadingOlder: boolean
  olderError?: string
  onLoadOlder: () => void
  disabled?: boolean
}

export interface AiUiMessage {
  id: string
  renderKey?: string
  conversationId: string
  role: 'user' | 'assistant' | 'system' | 'tool'
  blocks: AiContentBlock[]
  attachments?: { filename: string; size: number; media_type: string }[]
  filesPending?: boolean
  status: 'pending' | 'streaming' | 'completed' | 'interrupted' | 'failed'
  createdAt?: string
  reasoningSummary?: string
  model?: string
  feedback?: 'like' | 'dislike' | null
  feedbackError?: boolean
  metrics?: {
    durationMs?: number
    tokenUsage?: {
      inputTokens: number
      outputTokens: number
      totalTokens: number
    }
  }
}

export interface AiUiProvider {
  supportsImages?: boolean
  id: string
  name: string
  defaultBaseUrl?: string | null
  defaultModel?: string | null
  isDefault?: boolean
  isEnabled?: boolean
}

export interface AiUiProviderProfile {
  supportsImages?: boolean
  id: string
  provider: string
  name: string
  baseUrl: string
  model: string
  isDefault: boolean
  hasApiKey: boolean
  apiKeyHint?: string | null
}

export interface AiProviderDraft {
  supportsImages?: boolean
  provider: string
  name: string
  baseUrl: string
  model: string
  apiKey?: string
  isDefault: boolean
}

export type AiRunState =
  | { status: 'idle' }
  | { status: 'running'; messageId?: string }
  | {
      status: 'error'
      code?: string
      message: string
      retryable?: boolean
      retryDraft?: AiComposerSubmitPayload
    }

export interface AiCustomBlockValue {
  name: string
  payload: AiJsonValue
}

export type AiRendererRegistry = Record<
  string,
  (block: AiCustomBlockValue) => ReactNode
>
