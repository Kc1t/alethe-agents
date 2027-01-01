import { useState } from 'react'

import { usePolling } from '../../hooks/usePolling'
import { useUiStore } from '../../stores/uiStore'

const CLOCK_REFRESH_MS = 30_000
export function useHomeClock(): Date {
  const [now, setNow] = useState(() => new Date())
  const visible = useUiStore((s) => s.activeView === 'home')
  usePolling(
    () => {
      if (!document.hidden) setNow(new Date())
    },
    CLOCK_REFRESH_MS,
    visible,
  )
  return now
}
