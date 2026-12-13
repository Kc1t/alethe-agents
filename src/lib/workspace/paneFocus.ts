import type { Project, WorkspaceContainer } from '../types'

export type PaneRef = { projectId: string; terminalId: string }

/** The slice of the projects store that pane focus decisions read. */
export type PaneFocusState = {
  projects: Project[]
  workspace: { containers: WorkspaceContainer[]; focusedTerminalId?: string | null }
}

function terminalOf(state: PaneFocusState, ref: PaneRef) {
  return state.projects
    .find((project) => project.id === ref.projectId)
    ?.terminals.find((terminal) => terminal.id === ref.terminalId)
}

/**
 * Whether a pane is drawn right now: listed by an expanded container, or a member of a pane group
 * whose first member (the one the container draws it through) is listed.
 */
export function isPaneOnScreen(state: PaneFocusState, ref: PaneRef): boolean {
  if (!terminalOf(state, ref)) return false
  const project = state.projects.find((item) => item.id === ref.projectId)
  const leader =
    project?.paneGroups?.find((group) => group.paneIds.includes(ref.terminalId))?.paneIds[0] ??
    ref.terminalId
  return state.workspace.containers.some(
    (container) =>
      container.projectId === ref.projectId &&
      !container.collapsed &&
      (container.paneIds.includes(ref.terminalId) || container.paneIds.includes(leader)),
  )
}

/** A pane that keyboard focus can go to: an enabled terminal (not a doc, web or board pane). */
function isFocusableTerminal(state: PaneFocusState, ref: PaneRef): boolean {
  const terminal = terminalOf(state, ref)
  return Boolean(terminal && !terminal.disabled && (!terminal.kind || terminal.kind === 'terminal'))
}

/** The pane that has keyboard focus: the selected terminal, else the workspace's focused pane. */
export function focusedPaneOnScreen(
  state: PaneFocusState,
  activeTerminal: PaneRef | null,
): PaneRef | null {
  if (activeTerminal && isPaneOnScreen(state, activeTerminal)) return activeTerminal
  const focusedId = state.workspace.focusedTerminalId
  if (!focusedId) return null
  const container = state.workspace.containers.find((item) => item.paneIds.includes(focusedId))
  if (!container) return null
  const ref = { projectId: container.projectId, terminalId: focusedId }
  return isPaneOnScreen(state, ref) ? ref : null
}

/** Indices of a list ordered by distance from `slot`: the slot itself, then before, then after. */
function nearestFirst(length: number, slot: number): number[] {
  const order: number[] = []
  for (let distance = 0; order.length < length; distance += 1) {
    const before = slot - distance
    const after = slot + distance
    if (distance === 0) {
      if (slot >= 0 && slot < length) order.push(slot)
      continue
    }
    if (before >= 0 && before < length) order.push(before)
    if (after >= 0 && after < length) order.push(after)
    if (before < 0 && after >= length) break
  }
  return order
}

/**
 * The terminal that should take focus once `closed` left the workspace: the one that slid into
 * its place in the same container, else the nearest one around it, else the first terminal on
 * screen anywhere. Null when no terminal is left.
 */
export function paneAfterClose(
  before: PaneFocusState,
  after: PaneFocusState,
  closed: PaneRef,
): PaneRef | null {
  const container = before.workspace.containers.find(
    (item) => item.projectId === closed.projectId && item.paneIds.includes(closed.terminalId),
  )
  if (container) {
    const slot = container.paneIds.indexOf(closed.terminalId)
    const survivor = after.workspace.containers.find(
      (item) =>
        item.projectId === container.projectId &&
        item.gridId === container.gridId &&
        !item.collapsed,
    )
    const remaining = survivor?.paneIds.filter((id) => id !== closed.terminalId) ?? []
    for (const index of nearestFirst(remaining.length, Math.min(slot, remaining.length - 1))) {
      const ref = { projectId: container.projectId, terminalId: remaining[index] }
      if (isFocusableTerminal(after, ref)) return ref
    }
  }
  for (const item of after.workspace.containers) {
    if (item.collapsed) continue
    for (const terminalId of item.paneIds) {
      const ref = { projectId: item.projectId, terminalId }
      if (ref.terminalId !== closed.terminalId && isFocusableTerminal(after, ref)) return ref
    }
  }
  return null
}

/** Panes that containers listed before an update and no longer list after it. */
export function panesLeftWorkspace(before: PaneFocusState, after: PaneFocusState): PaneRef[] {
  const listed = new Set(
    after.workspace.containers.flatMap((item) =>
      item.paneIds.map((id) => `${item.projectId}\u0000${id}`),
    ),
  )
  return before.workspace.containers.flatMap((item) =>
    item.paneIds
      .filter((id) => !listed.has(`${item.projectId}\u0000${id}`))
      .map((terminalId) => ({ projectId: item.projectId, terminalId })),
  )
}
