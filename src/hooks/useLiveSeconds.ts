import { useEffect, useState } from 'react'

const LIVE_TICK_MS = 1_000

export function useLiveSeconds(
  seconds: number | null,
  live: boolean,
  since?: number,
): number | null {
  const [now, setNow] = useState(() => Date.now())
  const [anchor, setAnchor] = useState(() => ({ seconds, at: Date.now() }))
  if (since === undefined && anchor.seconds !== seconds) setAnchor({ seconds, at: Date.now() })
  useEffect(() => {
    if (!live) return
    const timer = window.setInterval(() => setNow(Date.now()), LIVE_TICK_MS)
    return () => window.clearInterval(timer)
  }, [live])
  if (seconds === null) return null
  const at = since ?? anchor.at
  return live ? seconds + Math.max(0, (now - at) / 1_000) : seconds
}
