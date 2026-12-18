import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { readSavedUi, saveUi, startViewFor } from './uiRestore'

/**
 * Picks the first view the moment the saved preferences load, before the hydrated shell first
 * draws, so a window that starts on Home does not show the workspace for a frame first. Unless the
 * window always starts on Home, it reopens on the view and sidebar tabs it was left on; those are
 * kept per profile from then on.
 */
export function chooseStartViewOnHydration(): () => void {
  let stopSaving: (() => void) | null = null
  const stopWatching = useProjectsStore.subscribe((state, previous) => {
    if (!state.hydrated || previous.hydrated) return
    // The profile's storage namespace is only known once hydration starts.
    const saved = readSavedUi()
    const ui = useUiStore.getState()
    ui.setActiveView(startViewFor(state.preferences.alwaysStartOnHome, saved))
    if (saved.rightSidebarMode) ui.setRightSidebarMode(saved.rightSidebarMode)
    if (saved.leftSidebarTab) ui.setLeftSidebarTab(saved.leftSidebarTab)
    stopSaving?.()
    stopSaving = useUiStore.subscribe((next, before) => {
      if (
        next.activeView !== before.activeView ||
        next.rightSidebarMode !== before.rightSidebarMode ||
        next.leftSidebarTab !== before.leftSidebarTab
      )
        saveUi(next)
    })
  })
  return () => {
    stopWatching()
    stopSaving?.()
  }
}
