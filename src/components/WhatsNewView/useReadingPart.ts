import { type RefObject, useCallback, useEffect, useState } from 'react'

/** Distance from the top at which a part counts as being read. */
const READING_LINE = 140
const END_SLACK = 4

/** The part on screen, for the index beside the page. */
export function useReadingPart(page: RefObject<HTMLElement | null>, version: string) {
  const [reading, setReading] = useState<string | null>(null)

  const follow = useCallback(() => {
    const view = page.current
    if (!view) return
    const parts = [...view.querySelectorAll<HTMLElement>('[data-part]')]
    const line = view.getBoundingClientRect().top + READING_LINE
    const atEnd =
      view.scrollTop > 0 && view.scrollTop + view.clientHeight >= view.scrollHeight - END_SLACK
    const passed = parts.filter((part) => part.getBoundingClientRect().top <= line)
    const current = atEnd ? parts.at(-1) : (passed.at(-1) ?? parts[0])
    setReading(current?.dataset.part ?? null)
  }, [page])

  useEffect(() => {
    if (page.current) page.current.scrollTop = 0
    follow()
  }, [page, version, follow])

  const goTo = (id: string) => {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    page.current
      ?.querySelector(`[data-part="${id}"]`)
      ?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' })
  }

  return { reading, follow, goTo }
}
