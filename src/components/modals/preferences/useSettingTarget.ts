import { type RefObject, useEffect } from 'react'

import { setSectionCollapsed } from '../../../lib/settingsSections'

const SETTING_TARGET_TIMEOUT_MS = 2000

function findSettingTarget(content: HTMLElement, target: string): HTMLElement | undefined {
  return Array.from(content.querySelectorAll<HTMLElement>('[data-setting-id]')).find(
    (element) => element.dataset.settingId === target,
  )
}

// Lazy pages commit after the navigation frame, so the target is watched for a moment, then dropped
export function useScrollToSettingTarget(
  contentRef: RefObject<HTMLElement | null>,
  target: string | null,
  page: string,
  setTarget: (target: string | null) => void,
): void {
  useEffect(() => {
    const content = contentRef.current
    if (!target || !content) return
    setSectionCollapsed(target, false)
    const reveal = () => {
      const element = findSettingTarget(content, target)
      if (!element) return false
      element.scrollIntoView({ block: 'start', behavior: 'auto' })
      element.focus({ preventScroll: true })
      setTarget(null)
      return true
    }
    const observer = new MutationObserver(() => {
      if (reveal()) observer.disconnect()
    })
    observer.observe(content, { childList: true, subtree: true })
    const frame = window.requestAnimationFrame(() => {
      if (reveal()) observer.disconnect()
    })
    const giveUp = window.setTimeout(() => {
      observer.disconnect()
      setTarget(null)
    }, SETTING_TARGET_TIMEOUT_MS)
    return () => {
      observer.disconnect()
      window.cancelAnimationFrame(frame)
      window.clearTimeout(giveUp)
    }
  }, [contentRef, target, page, setTarget])
}
