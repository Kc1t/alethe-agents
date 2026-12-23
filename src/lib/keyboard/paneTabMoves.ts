import { useProjectsStore } from '../../stores/projectsStore'
import type { PaneRef } from '../workspace/paneFocus'

/** Moves a pane to the next workspace tab. False when it is not on screen or there is one tab. */
export function movePaneToNextTab(pane: PaneRef): boolean {
  return useProjectsStore.getState().moveFocusedPaneToNextTab(pane.terminalId)
}

/** Moves a pane to the previous workspace tab. False when it is not on screen or there is one tab. */
export function movePaneToPreviousTab(pane: PaneRef): boolean {
  return useProjectsStore.getState().moveFocusedPaneToPreviousTab(pane.terminalId)
}
