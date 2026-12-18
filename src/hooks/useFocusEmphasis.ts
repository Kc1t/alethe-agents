import { useEffect, useState } from 'react'

import { focusEmphasisApplies } from '../lib/layout/focusEmphasis'
import type { Project, WorkspaceContainer } from '../lib/types'
import { type ProjectsState, useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'

const EMPHASIS_MOTION_MS = 260

type ScreenState = Pick<ProjectsState, 'projects'> & {
  workspace: { containers: WorkspaceContainer[] }
  preferences: Pick<
    ProjectsState['preferences'],
    'workspaceFlat' | 'fullscreenContainerId' | 'isolatedPaneId'
  >
}

function cellCount(project: Project | undefined, paneIds: readonly string[]): number {
  const grouped = new Set(project?.paneGroups?.flatMap((group) => group.paneIds.slice(1)) ?? [])
  return paneIds.filter((id) => !grouped.has(id)).length
}

// Grouped panes share one cell, like PaneArea draws them
export function onScreenCellCount(state: ScreenState): number {
  const { containers } = state.workspace
  const { workspaceFlat, fullscreenContainerId, isolatedPaneId } = state.preferences
  const projectOf = (container: WorkspaceContainer) =>
    state.projects.find((project) => project.id === container.projectId)
  const fullscreen = fullscreenContainerId
    ? containers.find((container) => container.projectId === fullscreenContainerId)
    : undefined
  if (fullscreen) {
    const project = projectOf(fullscreen)
    if (isolatedPaneId && project?.terminals.some((terminal) => terminal.id === isolatedPaneId))
      return 1
    return cellCount(project, fullscreen.paneIds)
  }
  return containers
    .filter((container) => workspaceFlat || !container.collapsed)
    .reduce((total, container) => total + cellCount(projectOf(container), container.paneIds), 0)
}

export function useFocusEmphasisAvailable(): boolean {
  return useProjectsStore((state) => focusEmphasisApplies(onScreenCellCount(state)))
}

// The pane the grid currently expands, or null when the mode is off or does not apply
export function useEmphasizedPaneId(): string | null {
  const enabled = useProjectsStore((state) => state.preferences.expandFocusedPane)
  const available = useFocusEmphasisAvailable()
  const focused = useUiStore((state) => state.activeTerminal?.terminalId ?? null)
  return enabled && available ? focused : null
}

// Stays true a moment after emphasis ends, so sizes also animate back
export function useEmphasisMotion(active: boolean): boolean {
  const [settling, setSettling] = useState(false)
  const [previous, setPrevious] = useState(active)
  if (previous !== active) {
    setPrevious(active)
    if (!active) setSettling(true)
  }
  useEffect(() => {
    if (!settling) return
    const timer = setTimeout(() => setSettling(false), EMPHASIS_MOTION_MS)
    return () => clearTimeout(timer)
  }, [settling])
  return active || settling
}

export function toggleExpandFocusedPane(): void {
  const projects = useProjectsStore.getState()
  projects.setPreferences({ expandFocusedPane: !projects.preferences.expandFocusedPane })
}
