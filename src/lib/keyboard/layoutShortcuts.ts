import { selectActiveProject, useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { type ResizeAxis, resizePaneElement } from '../layout/paneResize'
import { openChatPane } from '../sessions/quickSessions'
import { focusPane } from '../workspace/paneActions'
import {
  nearestPaneInDirection,
  type PaneDirection,
  visiblePaneBoxes,
  visiblePaneElement,
} from '../workspace/paneDirection'
import { focusedPaneOnScreen, type PaneRef } from '../workspace/paneFocus'
import { isInsideCodeEditor } from './focusTargets'
import { movePaneToNextTab, movePaneToPreviousTab } from './paneTabMoves'
import { matchesShortcut, type ShortcutId } from './shortcutRegistry'

const FOCUS_SHORTCUTS = [
  ['focusPaneLeft', 'left'],
  ['focusPaneRight', 'right'],
  ['focusPaneUp', 'up'],
  ['focusPaneDown', 'down'],
] as const satisfies readonly (readonly [ShortcutId, PaneDirection])[]

const RESIZE_SHORTCUTS = [
  ['growPaneWidth', 'horizontal', 1],
  ['shrinkPaneWidth', 'horizontal', -1],
  ['growPaneHeight', 'vertical', 1],
  ['shrinkPaneHeight', 'vertical', -1],
] as const satisfies readonly (readonly [ShortcutId, ResizeAxis, number])[]

function focusedPane(): PaneRef | null {
  return focusedPaneOnScreen(useProjectsStore.getState(), useUiStore.getState().activeTerminal)
}

function focusPaneToward(direction: PaneDirection): void {
  const from = focusedPane()
  const boxes = visiblePaneBoxes()
  const origin = from ? boxes.find((box) => box.terminalId === from.terminalId) : undefined
  // With nothing focused yet, the first pane on screen takes focus.
  const target = origin ? nearestPaneInDirection(origin, boxes, direction) : (boxes[0] ?? null)
  if (target) focusPane({ projectId: target.projectId, terminalId: target.terminalId })
}

/** A chat for the focused pane's project, opened beside it in the tab on screen. */
function openChatBesideFocusedPane(): void {
  const projects = useProjectsStore.getState()
  const pane = focusedPane()
  const project = pane
    ? projects.projects.find((item) => item.id === pane.projectId)
    : selectActiveProject(projects)
  if (!project) return
  const terminal = pane ? project.terminals.find((item) => item.id === pane.terminalId) : undefined
  const paneId = openChatPane(project.id, {
    cwd: terminal?.cwd || undefined,
    gridId: terminal?.gridId,
  })
  if (paneId) focusPane({ projectId: project.id, terminalId: paneId })
}

/**
 * The pane-layout shortcuts: directional focus, keyboard resize, a chat beside the focused pane
 * and moving it between tabs. Returns whether the event was one of them (and is consumed).
 */
export function handleLayoutShortcut(event: KeyboardEvent, inTerminal: boolean): boolean {
  const matches = (id: ShortcutId) => matchesShortcut(event, id, inTerminal)

  for (const [id, direction] of FOCUS_SHORTCUTS) {
    if (!matches(id)) continue
    event.preventDefault()
    focusPaneToward(direction)
    return true
  }

  // Alt+Shift+Arrows copy lines and extend selections in a code editor, so resizing yields there.
  // Ctrl+Alt+Arrows still move focus between panes: that is the way out of the editor.
  const inCodeEditor = isInsideCodeEditor(event.target)
  for (const [id, axis, steps] of RESIZE_SHORTCUTS) {
    if (inCodeEditor || !matches(id)) continue
    event.preventDefault()
    const pane = focusedPane()
    const element = pane ? visiblePaneElement(pane.terminalId) : null
    if (element) resizePaneElement(element, axis, steps)
    return true
  }

  if (matches('newChatHere')) {
    event.preventDefault()
    openChatBesideFocusedPane()
    return true
  }

  const moveToNext = matches('movePaneToNextTab')
  if (moveToNext || matches('movePaneToPreviousTab')) {
    event.preventDefault()
    const pane = focusedPane()
    if (pane) {
      if (moveToNext) movePaneToNextTab(pane)
      else movePaneToPreviousTab(pane)
    }
    return true
  }
  return false
}
