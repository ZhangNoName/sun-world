import type { AiContentBlock, AiStreamEvent } from '@sun-world/contracts'
import type { AiUiMessage } from '@sun-world/ai-ui'

export const localId = (prefix: 'chat' | 'user' | 'assistant') =>
  `${prefix}-local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

export function isLocalId(value: string) {
  return value.includes('-local-')
}

function isServerUserMessageId(
  userId: number | null,
  value: unknown
): value is string {
  if (typeof value !== 'string' || !value || value.startsWith('user-local-'))
    return false
  const guestTurn = /^guest_turn_[0-9a-f]{32}$/.test(value)
  return userId === null ? guestTurn : !guestTurn
}

export function runIdentity(
  userId: number | null,
  conversationId: string,
  parentMessageId?: string
) {
  return {
    conversation_id:
      userId !== null && conversationId.startsWith('chat-local-')
        ? undefined
        : conversationId,
    parent_message_id: isServerUserMessageId(userId, parentMessageId)
      ? parentMessageId
      : null,
  }
}

export function acknowledgedTurn(userId: number | null, event: AiStreamEvent) {
  const savedUserId = event.data.user_message_id
  const userMessageId = isServerUserMessageId(userId, savedUserId)
    ? savedUserId
    : null
  if (
    event.type !== 'run.started' &&
    !(event.type === 'run.failed' && userMessageId)
  )
    return null
  return { conversationId: event.conversation_id, userMessageId }
}

export function applyAssistantEvent(
  message: AiUiMessage,
  event: AiStreamEvent
): AiUiMessage {
  switch (event.type) {
    case 'run.started': {
      const model = stringValue(event.data.model)?.trim()
      if (!model || event.data.provider === 'metaphysics') return message
      return { ...message, model }
    }
    case 'content.delta': {
      const summary = event.data.reasoning_summary_part
      if (typeof summary === 'string' && summary.trim())
        return {
          ...message,
          reasoningSummary: message.reasoningSummary
            ? `${message.reasoningSummary}\n\n${summary}`
            : summary,
        }
      return typeof event.data.delta === 'string'
        ? {
            ...message,
            blocks: appendTextDelta(message.blocks, event.data.delta),
          }
        : message
    }
    case 'component.upsert': {
      const block = parseBlock(event.data.block)
      return block
        ? { ...message, blocks: [...message.blocks, block] }
        : message
    }
    case 'message.completed': {
      const blocks = parseBlocks(event.data.blocks)
      return {
        ...message,
        id: event.message_id,
        blocks: blocks.length ? blocks : message.blocks,
        status: 'completed',
        createdAt: event.created_at,
        reasoningSummary:
          stringValue(event.data.reasoning_summary)?.trim() ||
          message.reasoningSummary,
        metrics: parseMessageMetrics(event.data),
      }
    }
    case 'run.failed':
      return { ...message, status: 'failed' }
    default:
      return message
  }
}

export function mapMessage(value: {
  id: string
  conversation_id: string
  role: string
  blocks: unknown[]
  status: string
  created_at?: string
  feedback?: string | null
  attachments?: AiUiMessage['attachments']
}): AiUiMessage {
  const blocks = parseBlocks(value.blocks)
  const isSummary = (block: AiContentBlock) =>
    block.type === 'custom' && block.name === 'sun-world.reasoning-summary'
  const summary =
    value.role === 'assistant' ? blocks.find(isSummary) : undefined
  return {
    id: value.id,
    conversationId: value.conversation_id,
    ...(value.role === 'user' &&
      value.attachments?.length && {
        attachments: value.attachments,
      }),
    role: isRole(value.role) ? value.role : 'assistant',
    blocks: summary ? blocks.filter((block) => !isSummary(block)) : blocks,
    status: isMessageStatus(value.status) ? value.status : 'completed',
    createdAt: value.created_at,
    reasoningSummary:
      summary?.type === 'custom' && typeof summary.payload === 'string'
        ? summary.payload.trim() || undefined
        : undefined,
    feedback:
      value.feedback === 'like' || value.feedback === 'dislike'
        ? value.feedback
        : null,
  }
}

function parseMessageMetrics({
  duration_ms,
  usage,
}: AiStreamEvent['data']): AiUiMessage['metrics'] {
  const safeCount = (value: unknown) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
      ? value
      : undefined
  const durationMs = safeCount(duration_ms)
  const metrics: NonNullable<AiUiMessage['metrics']> = {}
  if (durationMs !== undefined) metrics.durationMs = durationMs
  if (usage && typeof usage === 'object' && !Array.isArray(usage)) {
    const inputTokens = safeCount(usage.input_tokens)
    const outputTokens = safeCount(usage.output_tokens)
    const totalTokens = safeCount(usage.total_tokens)
    if (
      inputTokens !== undefined &&
      outputTokens !== undefined &&
      totalTokens === inputTokens + outputTokens
    ) {
      metrics.tokenUsage = { inputTokens, outputTokens, totalTokens }
    }
  }
  return metrics.durationMs !== undefined || metrics.tokenUsage
    ? metrics
    : undefined
}

function parseBlocks(value: unknown): AiContentBlock[] {
  return Array.isArray(value)
    ? value
        .map(parseBlock)
        .filter((block): block is AiContentBlock => Boolean(block))
    : []
}

function parseBlock(value: unknown): AiContentBlock | null {
  if (!value || typeof value !== 'object' || !('type' in value)) return null
  const type = (value as { type?: unknown }).type
  if (
    !['text', 'table', 'chart', 'link', 'record', 'custom'].includes(
      String(type)
    )
  )
    return null
  return value as AiContentBlock
}

function appendTextDelta(
  blocks: AiContentBlock[],
  delta: string
): AiContentBlock[] {
  const index = blocks.findIndex((block) => block.type === 'text')
  if (index < 0)
    return [...blocks, { type: 'text', text: delta, format: 'markdown' }]
  return blocks.map((block, position) =>
    position === index && block.type === 'text'
      ? { ...block, text: block.text + delta }
      : block
  )
}

export function firstText(blocks: AiContentBlock[]) {
  return blocks.find((block) => block.type === 'text')?.text ?? ''
}

export function stringValue(value: unknown) {
  return typeof value === 'string' ? value : undefined
}

function isRole(value: string): value is AiUiMessage['role'] {
  return ['user', 'assistant', 'system', 'tool'].includes(value)
}

function isMessageStatus(value: string): value is AiUiMessage['status'] {
  return [
    'pending',
    'streaming',
    'completed',
    'interrupted',
    'failed',
  ].includes(value)
}
