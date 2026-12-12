import { useEffect, useState } from 'react'

import { fetchMetaphysicsAvailability } from '../api'

export type MetaphysicsAvailability = 'checking' | 'available' | 'unavailable'

export function useMetaphysicsAvailability() {
  const [status, setStatus] = useState<MetaphysicsAvailability>('checking')

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      let available = false
      try {
        available =
          (await fetchMetaphysicsAvailability(controller.signal)) === true
      } catch {
        // Older API deployments do not expose this capability.
      }
      if (controller.signal.aborted) return
      setStatus(available ? 'available' : 'unavailable')
      timer = setTimeout(refresh, 60_000)
    }
    void refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [])

  return status
}
