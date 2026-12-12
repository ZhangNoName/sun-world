import { useRef, useState } from 'react'
import { Link } from 'react-router'

import { messageText, type AiUiMessage } from '@sun-world/ai-ui'
import { SwButton } from '@sun-world/ui/sw-button'

import { saveDraft } from '@/modules/blog/api'

export function SaveAnswerDraft({
  message,
  author,
}: {
  message: AiUiMessage
  author: string
}) {
  const draftId = useRef<string | null>(null)
  const [savedId, setSavedId] = useState('')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

  async function handleSave() {
    if (saving || savedId) return
    setSaving(true)
    setFailed(false)
    try {
      // Only the visible answer belongs in a draft, never the prompt or reasoning.
      const content = messageText(message)
      const firstLine = content
        .trim()
        .split('\n', 1)[0]
        .replace(/^#{1,6}\s+/, '')
      const result = await saveDraft(
        (draftId.current ??= crypto.randomUUID()),
        {
          expected_revision: 0,
          blog_id: null,
          base_revision: null,
          document: {
            title: Array.from(firstLine).slice(0, 60).join(''),
            author,
            content,
            category: null,
            tag: [],
            abstract: '',
          },
        }
      )
      setSavedId(result.draft_id)
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  if (savedId) return <Link to={`/write?draft=${savedId}`}>打开私人草稿</Link>
  return (
    <>
      {failed && <span role="alert">草稿未保存</span>}
      <SwButton
        variant="ghost"
        size="sm"
        loading={saving}
        onClick={() => void handleSave()}
      >
        {saving ? '保存中…' : failed ? '重试保存草稿' : '存为私人草稿'}
      </SwButton>
    </>
  )
}
