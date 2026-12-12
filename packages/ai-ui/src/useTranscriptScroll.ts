import { useLayoutEffect, useRef } from 'react'
import type { AiHistoryControls, AiRunState, AiUiMessage } from './types'

export function useTranscriptScroll(
  conversationId: string | undefined,
  messages: AiUiMessage[],
  status: AiRunState['status'],
  history?: AiHistoryControls
) {
  const transcriptRef = useRef<HTMLElement>(null)
  const follow = useRef(true)
  const anchor = useRef<{ element: HTMLElement; top: number } | null>(null)
  const { loadingOlder, olderError, hasOlder } = history ?? {}

  function onScroll() {
    const el = transcriptRef.current
    if (el)
      follow.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 40
  }

  function loadOlder() {
    if (!history || loadingOlder) return
    const element =
      transcriptRef.current?.querySelector<HTMLElement>('.sw-ai-message')
    if (element) anchor.current = { element, top: element.offsetTop }
    history.onLoadOlder()
  }

  useLayoutEffect(() => {
    follow.current = true
    anchor.current = null
  }, [conversationId])

  useLayoutEffect(() => {
    const el = transcriptRef.current
    if (!el) return
    const previous = anchor.current
    // Only compensate for content inserted above the original first message.
    // A streaming reply below it or a scroll during the request must not jump.
    if (previous && el.contains(previous.element)) {
      const top = previous.element.offsetTop
      if (!olderError || el.scrollTop > 0) el.scrollTop += top - previous.top
      previous.top = top
      onScroll()
    } else if (follow.current) {
      el.scrollTop = el.scrollHeight
    }
    if (!loadingOlder) anchor.current = null
  }, [conversationId, messages, status, loadingOlder, olderError, hasOlder])

  return { transcriptRef, onScroll, loadOlder }
}
