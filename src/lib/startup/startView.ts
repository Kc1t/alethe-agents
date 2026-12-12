import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'

/**
 * Picks the first view the moment the saved preferences load, before the hydrated shell first
 * draws, so a window that starts on Home does not show the workspace for a frame first.
 */
export function chooseStartViewOnHydration(): () => void {
  return useProjectsStore.subscribe((state, previous) => {
    if (!state.hydrated || previous.hydrated) return
    useUiStore.getState().setActiveView(state.preferences.alwaysStartOnHome ? 'home' : 'workspace')
  })
}
