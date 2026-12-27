import { type RefObject, useEffect, useState } from 'react'

import { DEMO_AT, DEMO_CYCLE, DEMO_START } from '../../lib/onboarding/orchestrationDemo'

const TICK_MS = 120
const STILL = DEMO_AT.fade - 1

type DemoTime = { cycle: number; ms: number }

/** The time of the demonstration. It only runs while the person can see it. */
export function useDemoTime(ref: RefObject<HTMLElement | null>, visible: boolean): DemoTime {
  const [time, setTime] = useState<number>(DEMO_START)
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setTime(STILL)
      return
    }
    // The workspace stays mounted behind the other pages
    if (!visible) return
    let seen = true
    const watcher = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting
    })
    if (ref.current) watcher.observe(ref.current)
    let last = performance.now()
    const timer = setInterval(() => {
      const now = performance.now()
      // A window that was asleep goes on from where it stopped
      const passed = Math.min(now - last, TICK_MS * 4)
      last = now
      if (seen && !document.hidden) setTime((value) => value + passed)
    }, TICK_MS)
    return () => {
      clearInterval(timer)
      watcher.disconnect()
    }
  }, [ref, visible])
  return { cycle: Math.floor(time / DEMO_CYCLE), ms: time % DEMO_CYCLE }
}
