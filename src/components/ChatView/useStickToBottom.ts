import { type MutableRefObject, useCallback, useEffect, useRef, useState } from 'react'

export const STICK_THRESHOLD_PX = 64
export const AWAY_THRESHOLD_PX = 240

export type StickToBottom = {
  setScrollElement: (element: HTMLElement | null) => void
  setContentElement: (element: HTMLElement | null) => void
  away: boolean
  jumpToBottom: () => void
}

function distanceFromBottom(element: HTMLElement): number {
  return element.scrollHeight - element.scrollTop - element.clientHeight
}

function pinToBottom(element: HTMLElement, lastTop: MutableRefObject<number>): void {
  element.scrollTop = element.scrollHeight
  lastTop.current = element.scrollTop
}

function scrollBehavior(): ScrollBehavior {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
}

export function useStickToBottom(
  resetKey: string,
  followKey: string | undefined,
  visible = true,
): StickToBottom {
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null)
  const [contentElement, setContentElement] = useState<HTMLElement | null>(null)
  const [away, setAway] = useState(false)
  const locked = useRef(true)
  const lastTop = useRef(0)
  const followed = useRef<{ resetKey: string; followKey: string | undefined } | null>(null)

  const jumpToBottom = useCallback(() => {
    if (!scrollElement || !visible) return
    locked.current = true
    setAway(false)
    scrollElement.scrollTo({ top: scrollElement.scrollHeight, behavior: scrollBehavior() })
  }, [scrollElement, visible])

  useEffect(() => {
    if (!scrollElement || !visible) return
    let holding = false
    const follow = () => {
      if (locked.current && !holding) pinToBottom(scrollElement, lastTop)
    }
    const onScroll = () => {
      const distance = distanceFromBottom(scrollElement)
      if (distance <= STICK_THRESHOLD_PX) locked.current = true
      else if (scrollElement.scrollTop < lastTop.current) locked.current = false
      lastTop.current = scrollElement.scrollTop
      setAway(distance > AWAY_THRESHOLD_PX)
    }
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) locked.current = false
    }
    const hold = () => {
      holding = true
    }
    const release = () => {
      holding = false
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(follow)
    observer?.observe(scrollElement)
    if (contentElement) observer?.observe(contentElement)
    scrollElement.addEventListener('scroll', onScroll, { passive: true })
    scrollElement.addEventListener('wheel', onWheel, { passive: true })
    scrollElement.addEventListener('pointerdown', hold)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    return () => {
      observer?.disconnect()
      scrollElement.removeEventListener('scroll', onScroll)
      scrollElement.removeEventListener('wheel', onWheel)
      scrollElement.removeEventListener('pointerdown', hold)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
    }
  }, [scrollElement, contentElement, visible])

  useEffect(() => {
    if (!visible) return
    if (followed.current?.resetKey !== resetKey || followed.current?.followKey !== followKey) {
      locked.current = true
      setAway(false)
      followed.current = { resetKey, followKey }
    }
    if (scrollElement && locked.current) pinToBottom(scrollElement, lastTop)
  }, [resetKey, followKey, scrollElement, visible])

  return { setScrollElement, setContentElement, away, jumpToBottom }
}
