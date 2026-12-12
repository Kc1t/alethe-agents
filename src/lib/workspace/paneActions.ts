import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { focusedPaneOnScreen, paneAfterClose, type PaneRef } from './paneFocus'

/** Selects a pane and moves keyboard focus into it, as clicking it would. */
export function focusPane(ref: PaneRef): void {
  const ui = useUiStore.getState()
  useProjectsStore.getState().focusWorkspaceTerminal(ref.projectId, ref.terminalId)
  ui.setActiveTerminal(ref.projectId, ref.terminalId)
  ui.requestPaneFocus(ref.terminalId)
}

/**
 * Closes the pane that has keyboard focus and hands focus to its neighbour. Returns false when
 * no pane is focused, so nothing is closed.
 */
export function closeFocusedPane(): boolean {
  const before = useProjectsStore.getState()
  const target = focusedPaneOnScreen(before, useUiStore.getState().activeTerminal)
  if (!target) return false
  before.closePane(target.projectId, target.terminalId)
  const next = paneAfterClose(before, useProjectsStore.getState(), target)
  if (next) focusPane(next)
  return true
}
