import { useEffect, useRef, useState } from 'react'

import { updateAdminAlert, type AlertAction } from '../product-api'
import type { MetricSource } from './useAdminMetrics'

type Feedback = 'conflict' | 'error' | AlertAction['action']

export function useAlertActions(source?: MetricSource) {
  const writing = useRef<AbortController | null>(null)
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState<Feedback>()
  useEffect(() => () => writing.current?.abort(), [])

  async function submit(command: AlertAction) {
    if (writing.current || source?.status !== 'ready') return
    const controller = new AbortController()
    writing.current = controller
    setPending(true)
    setFeedback(undefined)
    try {
      await updateAdminAlert(command, controller.signal)
      if (!controller.signal.aborted) setFeedback(command.action)
    } catch (error) {
      if (controller.signal.aborted) return
      const conflict =
        error &&
        typeof error === 'object' &&
        'status' in error &&
        error.status === 409
      setFeedback(conflict ? 'conflict' : 'error')
    } finally {
      // A lost response can follow a committed change. Always read back before allowing another write.
      if (!controller.signal.aborted) {
        await source.refresh()
        if (!controller.signal.aborted) {
          writing.current = null
          setPending(false)
        }
      }
    }
  }
  return {
    disabled: pending || source?.status !== 'ready',
    feedback,
    submit,
  }
}

export type AlertControls = ReturnType<typeof useAlertActions>
