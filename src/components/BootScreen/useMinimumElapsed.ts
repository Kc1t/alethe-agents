import { useEffect, useState } from 'react'

export function useMinimumElapsed(durationMs: number): boolean {
  const [elapsed, setElapsed] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setElapsed(true), durationMs)
    return () => window.clearTimeout(timer)
  }, [durationMs])
  return elapsed
}
