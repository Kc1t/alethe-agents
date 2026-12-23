import { useEffect, useRef, useState } from 'react'

/**
 * Returns `value` at most once per `intervalMs` while `enabled`, always ending on the latest value.
 * When not enabled the value passes straight through.
 */
export function useThrottledValue<T>(value: T, intervalMs: number, enabled: boolean): T {
  const [shown, setShown] = useState(value)
  const shownAt = useRef(0)
  useEffect(() => {
    if (!enabled) return
    const wait = Math.max(0, shownAt.current + intervalMs - Date.now())
    const timer = window.setTimeout(() => {
      shownAt.current = Date.now()
      setShown(value)
    }, wait)
    return () => window.clearTimeout(timer)
  }, [value, intervalMs, enabled])
  return enabled ? shown : value
}
