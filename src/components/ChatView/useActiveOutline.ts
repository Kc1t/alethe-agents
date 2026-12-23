import { useEffect, useState } from 'react'

const ACTIVE_LINE = 0.3

export function outlineTarget(scroller: HTMLElement, id: string): HTMLElement | null {
  return scroller.querySelector<HTMLElement>(`[data-outline-id="${CSS.escape(id)}"]`)
}

export function useActiveOutline(scroller: HTMLElement | null, ids: string[]): string | null {
  const [active, setActive] = useState<string | null>(null)
  const key = ids.join('|')

  useEffect(() => {
    if (!scroller) return
    const list = key ? key.split('|') : []
    let frame = 0
    const measure = () => {
      frame = 0
      const top = scroller.getBoundingClientRect().top
      const line = top + scroller.clientHeight * ACTIVE_LINE
      let current = list[0] ?? null
      for (const id of list) {
        const target = outlineTarget(scroller, id)
        if (target && target.getBoundingClientRect().top <= line) current = id
      }
      setActive(current)
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure)
    }
    measure()
    scroller.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      scroller.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [scroller, key])

  return active
}
