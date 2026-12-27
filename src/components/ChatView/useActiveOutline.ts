import { useEffect, useState } from 'react'

const ACTIVE_LINE = 0.3

export function outlineTarget(scroller: HTMLElement, id: string): HTMLElement | null {
  return scroller.querySelector<HTMLElement>(`[data-outline-id="${CSS.escape(id)}"]`)
}

export function useActiveOutline(
  scroller: HTMLElement | null,
  ids: string[],
  visible = true,
): string | null {
  const [active, setActive] = useState<string | null>(null)
  const key = ids.join('|')

  useEffect(() => {
    if (!scroller || !visible) return
    const list = key ? key.split('|') : []
    // Query once, not once per prompt on every scroll through a large transcript.
    const byId = new Map(
      Array.from(scroller.querySelectorAll<HTMLElement>('[data-outline-id]'), (element) => [
        element.dataset.outlineId,
        element,
      ]),
    )
    const targets = list.flatMap((id) => {
      const element = byId.get(id)
      return element ? [{ id, element }] : []
    })
    let frame = 0
    const measure = () => {
      frame = 0
      const top = scroller.getBoundingClientRect().top
      const line = top + scroller.clientHeight * ACTIVE_LINE
      let current = targets[0]?.id ?? null
      let low = 0
      let high = targets.length - 1
      // Prompts follow document order; finding the last one above the reading line is logarithmic.
      while (low <= high) {
        const middle = Math.floor((low + high) / 2)
        const target = targets[middle]
        if (target.element.getBoundingClientRect().top <= line) {
          current = target.id
          low = middle + 1
        } else high = middle - 1
      }
      setActive(current)
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure)
    }
    schedule()
    const resize = new ResizeObserver(schedule)
    resize.observe(scroller)
    if (scroller.firstElementChild) resize.observe(scroller.firstElementChild)
    scroller.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      resize.disconnect()
      scroller.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [scroller, key, visible])

  return active
}
