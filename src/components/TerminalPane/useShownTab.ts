import { useLayoutEffect, useRef } from 'react'

import { useBackgroundTabsStore } from '../../stores/backgroundTabsStore'

/**
 * Tells the background terminals that this pane runs the tab, so none of them runs it too, and
 * lets an agent start it again here.
 */
export function useShownTab(tabId: string | undefined, relaunch: () => void): void {
  const show = useBackgroundTabsStore((state) => state.show)
  const latest = useRef(relaunch)
  useLayoutEffect(() => {
    latest.current = relaunch
  })
  // Before the effects that mount a terminal, so two never attach to one process.
  useLayoutEffect(() => {
    if (!tabId) return undefined
    return show(tabId, () => latest.current())
  }, [show, tabId])
}
