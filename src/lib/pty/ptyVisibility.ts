import { useSyncExternalStore } from 'react'

import { useBackgroundTabsStore } from '../../stores/backgroundTabsStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'

export type PtyVisibilitySets = {
  /** Streaming PTYs: on screen, or kept alive in a hidden workspace tab. */
  visible: Set<string>
  /** Only the PTYs a person can see right now; kept-alive panes are left out. */
  onScreen: Set<string>
  focused: Set<string>
}

export function computeVisibleFocusedPtyIds(): PtyVisibilitySets {
  const projectsState = useProjectsStore.getState()
  const ui = useUiStore.getState()
  const visible = new Set<string>()
  const onScreen = new Set<string>()
  const focused = new Set<string>()
  const workspaceVisible = ui.activeView === 'workspace'
  const focusedTerminalIds = new Set(
    [ui.focusedTerminalId, ui.activeTerminal?.terminalId].filter(
      (id): id is string => typeof id === 'string',
    ),
  )

  // The isolated (fullscreen) pane is shown even when its container is collapsed.
  const isolatedPaneId = projectsState.preferences.isolatedPaneId

  // Panes of hidden-but-mounted workspace tabs count as visible: they keep streaming so
  // switching back to their tab costs nothing.
  const keptAlivePaneIds = new Set(ui.keptAlivePaneIds)
  const backgroundTabIds = new Set(useBackgroundTabsStore.getState().tabs.map((tab) => tab.tabId))

  for (const project of projectsState.projects) {
    const container = projectsState.workspace.containers.find(
      (entry) => entry.projectId === project.id,
    )
    for (const terminal of project.terminals) {
      const activeTab = terminal.tabs.find((tab) => tab.id === terminal.activeTabId)
      const inNormalGrid =
        container && !container.collapsed && container.paneIds.includes(terminal.id)
      const isIsolatedPane = terminal.id === isolatedPaneId
      const isKeptAlive = keptAlivePaneIds.has(terminal.id)
      if (activeTab?.ptyId && workspaceVisible && (inNormalGrid || isIsolatedPane)) {
        visible.add(activeTab.ptyId)
        onScreen.add(activeTab.ptyId)
      } else if (activeTab?.ptyId && workspaceVisible && isKeptAlive) {
        visible.add(activeTab.ptyId)
      }
      if (activeTab?.ptyId && (focusedTerminalIds.has(terminal.id) || isIsolatedPane)) {
        focused.add(activeTab.ptyId)
      }
      // A prompt is typed only once the agent's screen says it is ready, so that screen has to be
      // streaming even where no pane shows it.
      for (const tab of terminal.tabs) {
        if (tab.ptyId && tab.initialInput && backgroundTabIds.has(tab.id)) visible.add(tab.ptyId)
      }
    }
  }

  // The orchestration board's inspector shows a shell's terminal in an overlay, which is no pane of
  // any workspace tab. Without this the loop above never sees it: its PTY would be reported hidden,
  // so it would get no scrollback replay and its output stream would be switched off while the
  // overlay still accepts keystrokes. The overlay clears this the moment it closes.
  const inspectorId = ui.inspectorPtyId
  if (inspectorId) {
    visible.add(inspectorId)
    onScreen.add(inspectorId)
    focused.add(inspectorId)
  }

  return { visible, onScreen, focused }
}

type ProjectsState = ReturnType<typeof useProjectsStore.getState>
type UiState = ReturnType<typeof useUiStore.getState>

/** The parts of the projects store that `computeVisibleFocusedPtyIds` reads. */
function projectsInputsChanged(next: ProjectsState, prev: ProjectsState): boolean {
  return (
    next.projects !== prev.projects ||
    next.workspace.containers !== prev.workspace.containers ||
    next.preferences.isolatedPaneId !== prev.preferences.isolatedPaneId
  )
}

/** The parts of the UI store that `computeVisibleFocusedPtyIds` reads. */
function uiInputsChanged(next: UiState, prev: UiState): boolean {
  return (
    next.activeView !== prev.activeView ||
    next.focusedTerminalId !== prev.focusedTerminalId ||
    next.activeTerminal?.terminalId !== prev.activeTerminal?.terminalId ||
    next.keptAlivePaneIds !== prev.keptAlivePaneIds ||
    next.inspectorPtyId !== prev.inspectorPtyId
  )
}

function sameIds(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

function sameSets(a: PtyVisibilitySets, b: PtyVisibilitySets): boolean {
  return (
    sameIds(a.visible, b.visible) &&
    sameIds(a.onScreen, b.onScreen) &&
    sameIds(a.focused, b.focused)
  )
}

// One pair of store subscriptions serves every pane: each pane used to add its own pair, and any
// change to either store, relevant or not, threw the cached sets away.
const listeners = new Set<() => void>()
let cached: PtyVisibilitySets | null = null
let unsubscribeStores: (() => void) | null = null

function recompute(): void {
  const next = computeVisibleFocusedPtyIds()
  if (cached && sameSets(cached, next)) return
  cached = next
  for (const listener of [...listeners]) listener()
}

function startStoreSubscriptions(): () => void {
  cached = computeVisibleFocusedPtyIds()
  const unsubProjects = useProjectsStore.subscribe((next, prev) => {
    if (projectsInputsChanged(next, prev)) recompute()
  })
  const unsubUi = useUiStore.subscribe((next, prev) => {
    if (uiInputsChanged(next, prev)) recompute()
  })
  const unsubBackground = useBackgroundTabsStore.subscribe((next, prev) => {
    if (next.tabs !== prev.tabs) recompute()
  })
  return () => {
    unsubProjects()
    unsubUi()
    unsubBackground()
    cached = null
  }
}

function subscribePtyVisibility(callback: () => void): () => void {
  listeners.add(callback)
  unsubscribeStores ??= startStoreSubscriptions()
  return () => {
    listeners.delete(callback)
    if (listeners.size > 0 || !unsubscribeStores) return
    unsubscribeStores()
    unsubscribeStores = null
  }
}

function visibilitySets(): PtyVisibilitySets {
  // Without a live subscription nothing keeps a cache current, so read the stores directly.
  return cached ?? computeVisibleFocusedPtyIds()
}

export function usePtyPanelVisible(ptyId: string | undefined): boolean {
  return useSyncExternalStore(subscribePtyVisibility, () => {
    if (!ptyId) return false
    return visibilitySets().visible.has(ptyId)
  })
}

/** Whether the PTY's pane is on screen, as opposed to streaming in a kept-alive tab. */
export function usePtyPanelOnScreen(ptyId: string | undefined): boolean {
  return useSyncExternalStore(subscribePtyVisibility, () => {
    if (!ptyId) return false
    return visibilitySets().onScreen.has(ptyId)
  })
}
