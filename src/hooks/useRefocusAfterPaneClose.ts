import { useEffect } from 'react'

import { APP_SHELL_ID } from '../lib/appShell'
import { focusPane } from '../lib/workspace/paneActions'
import { isPaneOnScreen, paneAfterClose, panesLeftWorkspace } from '../lib/workspace/paneFocus'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'

/** Whether keyboard focus is nowhere: on the page itself or parked on the app shell. */
function focusIsLost(): boolean {
  const active = document.activeElement
  return !active || active === document.body || active.id === APP_SHELL_ID
}

/**
 * When a pane closes (its own button, a menu, a shortcut) and focus went down with it, moves
 * focus to the neighbouring terminal so typing keeps going somewhere. Focus that already sits
 * elsewhere (an input, the sidebar, a modal) is left alone.
 */
export function useRefocusAfterPaneClose(): void {
  useEffect(() => {
    let frame: number | null = null
    const unsubscribe = useProjectsStore.subscribe((state, previous) => {
      if (state.workspace.containers === previous.workspace.containers) return
      const [closed] = panesLeftWorkspace(previous, state)
      if (!closed) return
      if (frame !== null) window.cancelAnimationFrame(frame)
      // React removes the closed pane's DOM after this update, so focus is judged a frame later.
      frame = window.requestAnimationFrame(() => {
        frame = null
        const ui = useUiStore.getState()
        if (ui.openModal || ui.activeView !== 'workspace' || !focusIsLost()) return
        const current = useProjectsStore.getState()
        const next = paneAfterClose(previous, current, closed)
        if (next && isPaneOnScreen(current, next)) focusPane(next)
      })
    })
    return () => {
      unsubscribe()
      if (frame !== null) window.cancelAnimationFrame(frame)
    }
  }, [])
}
