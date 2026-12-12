import { useCallback, useState } from 'react'

import {
  AiComposerSubmitError,
  type AiComposerSubmitPayload,
} from '@sun-world/ai-composer'

import type { AiUiMessage } from './types'

type Content = { value: string; files: File[] }
type Draft = Content & {
  pending?: symbol
  error?: string
  alternates?: Content[]
}

function empty(): Draft {
  return { value: '', files: [] }
}

function hasContent(draft: Content) {
  return Boolean(draft.value || draft.files.length)
}

export function useConversationDraft(
  id: string | undefined,
  messages: AiUiMessage[],
  authenticated?: boolean
) {
  const first = messages[0]?.renderKey ?? messages[0]?.id
  const [state, setState] = useState(() => ({
    id,
    first,
    authenticated,
    editorKey: id,
    current: empty(),
    saved: new Map<string, Draft>(),
  }))

  // Resolve the owner before rendering the editor. A server acknowledgement
  // retains the optimistic message key, so keep the same focused editor too.
  if (state.authenticated !== authenticated) {
    setState({
      id,
      first,
      authenticated,
      editorKey: id,
      current: empty(),
      saved: new Map(),
    })
  } else if (state.id !== id || state.first !== first) {
    setState((previous) => {
      const acknowledged =
        previous.id?.startsWith('chat-local-') &&
        id &&
        !id.startsWith('chat-local-') &&
        first &&
        previous.first === first
      if (previous.id === id || acknowledged) return { ...previous, id, first }

      const saved = new Map(previous.saved)
      const draft = previous.current
      if (
        previous.id &&
        (hasContent(draft) || draft.pending || draft.alternates?.length)
      )
        saved.set(previous.id, draft)
      const current = id ? (saved.get(id) ?? empty()) : empty()
      if (id) saved.delete(id)
      return { id, first, authenticated, editorKey: id, current, saved }
    })
  }

  function change(update: Partial<Draft>) {
    setState((latest) =>
      latest.editorKey === state.editorKey &&
      latest.authenticated === authenticated
        ? {
            ...latest,
            current: { ...latest.current, error: undefined, ...update },
          }
        : latest
    )
  }

  const discard = useCallback((deletedId: string) => {
    setState((latest) => {
      if (latest.id === deletedId) return { ...latest, current: empty() }
      if (!latest.saved.has(deletedId)) return latest
      const saved = new Map(latest.saved)
      saved.delete(deletedId)
      return { ...latest, saved }
    })
  }, [])

  // The first optimistic turn moves the composer from the home screen to
  // the transcript, so a rejected upload must outlive that editor instance.
  async function send(
    payload: AiComposerSubmitPayload,
    onSend: (payload: AiComposerSubmitPayload) => void | Promise<void>,
    retry = false
  ) {
    if (!payload.files.length) return onSend(payload)
    const pending = Symbol()
    change({ pending })
    const sent = {
      value: retry ? payload.markdown : state.current.value,
      files: payload.files,
    }
    let error: string | undefined
    try {
      // Queue even synchronous errors after the composer's optimistic clear.
      await Promise.resolve().then(() => onSend(payload))
    } catch (reason) {
      error =
        reason instanceof AiComposerSubmitError
          ? reason.message
          : '发送失败，请重试。'
    }

    function finish(draft: Draft): Draft {
      if (!error) return { ...draft, pending: undefined }
      if (hasContent(draft))
        return {
          ...draft,
          pending: undefined,
          error,
          alternates: [sent, ...(draft.alternates ?? [])],
        }
      return { ...sent, error, alternates: draft.alternates }
    }

    setState((latest) => {
      if (latest.current.pending === pending)
        return { ...latest, current: finish(latest.current) }
      for (const [key, draft] of latest.saved) {
        if (draft.pending !== pending) continue
        const saved = new Map(latest.saved)
        const next = finish(draft)
        if (hasContent(next) || next.alternates?.length) saved.set(key, next)
        else saved.delete(key)
        return { ...latest, saved }
      }
      return latest
    })
  }

  const { current } = state
  const alternates = current.alternates ?? []
  return {
    editorKey:
      authenticated === undefined
        ? state.editorKey
        : String(authenticated) + ':' + state.editorKey,
    value: current.value,
    files: current.files,
    error: current.error,
    pending: !!current.pending,
    hasAlternate: alternates.length > 0,
    swap: () => {
      const [next, ...remaining] = alternates
      if (hasContent(current))
        remaining.push({ value: current.value, files: current.files })
      change({ ...next, alternates: remaining })
    },
    onValueChange: (value: string) => change({ value }),
    onFilesChange: (files: File[]) => change({ files }),
    discard,
    send,
  }
}
