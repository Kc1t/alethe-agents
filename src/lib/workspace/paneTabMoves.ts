/**
 * Pure decisions behind placing one pane in a workspace tab: where a new pane opens, and how a tab's
 * snapshot changes when a pane moves into or out of it.
 */
import { DEFAULT_GRID_ID } from '../layout/projectGrids'
import type { Project, WorkspaceContainer, WorkspaceTab, WorkspaceViewSnapshot } from '../types'
import { cloneContainers, compositionLabel } from './workspaceNavigation'

/** `live` adds the pane to the open tab; `projectTab` opens it in its own project's tab. */
export type PanePlacement = 'live' | 'projectTab'

export type TabStep = 1 | -1

/** What happens to a container that shows the pane's project but another of its grids. */
export type GridMismatch = 'compose' | 'replace'

export type PaneRef = { projectId: string; paneId: string; gridId?: string }

/**
 * A new pane joins the open tab when that tab already shows its project, when nothing is open, or
 * when the user turned the project-tab behaviour off. Otherwise it opens in its project's own tab,
 * so panes of different projects never end up sharing a screen by accident.
 */
export function resolvePanePlacement(args: {
  containers: readonly WorkspaceContainer[]
  projectId: string
  opensInProjectTab: boolean
}): PanePlacement {
  if (!args.opensInProjectTab || args.containers.length === 0) return 'live'
  return args.containers.some((container) => container.projectId === args.projectId)
    ? 'live'
    : 'projectTab'
}

/**
 * Adds the pane to the snapshot under its project's container (or `fallback` when the snapshot has
 * none) and focuses it. A container showing another grid of the project either becomes an explicit
 * pane selection (`compose`) or is swapped for `fallback` (`replace`).
 */
export function addPaneToSnapshot(
  snapshot: WorkspaceViewSnapshot,
  pane: PaneRef,
  fallback: WorkspaceContainer,
  onGridMismatch: GridMismatch,
): WorkspaceViewSnapshot {
  const paneGrid = pane.gridId ?? DEFAULT_GRID_ID
  let addedContainer = false
  let containers = cloneContainers(snapshot.containers)
  const index = containers.findIndex((container) => container.projectId === pane.projectId)
  if (index === -1) {
    containers.push({ ...fallback, paneIds: withPane(fallback.paneIds, pane.paneId) })
    addedContainer = true
  } else {
    const existing = containers[index]
    const mismatch = Boolean(existing.gridId) && existing.gridId !== paneGrid
    containers = containers.map((container, at) => {
      if (at !== index) return container
      if (mismatch && onGridMismatch === 'replace')
        return { ...fallback, paneIds: withPane(fallback.paneIds, pane.paneId) }
      return {
        ...container,
        gridId: mismatch ? undefined : container.gridId,
        paneIds: withPane(container.paneIds, pane.paneId),
        collapsed: false,
        lastUsedAt: Date.now(),
      }
    })
  }
  const fullscreen = snapshot.fullscreenContainerId
  return {
    ...snapshot,
    containers,
    activeProjectId: pane.projectId,
    focusedTerminalId: pane.paneId,
    fullscreenContainerId: fullscreen === pane.projectId ? fullscreen : null,
    // A workspace grid arranges containers; a new container would have no cell in it.
    workspaceGridLayout: addedContainer ? undefined : snapshot.workspaceGridLayout,
  }
}

/** Removes the pane from every container, dropping a container it leaves empty. */
export function removePaneFromSnapshot(
  snapshot: WorkspaceViewSnapshot,
  paneId: string,
): WorkspaceViewSnapshot {
  const containers = snapshot.containers
    .map((container) => ({
      ...container,
      paneIds: container.paneIds.filter((id) => id !== paneId),
    }))
    .filter((container) => container.paneIds.length > 0)
  const remaining = new Set(containers.map((container) => container.projectId))
  const droppedContainer = containers.length !== snapshot.containers.length
  const activeProjectId =
    snapshot.activeProjectId && remaining.has(snapshot.activeProjectId)
      ? snapshot.activeProjectId
      : (containers[0]?.projectId ?? null)
  return {
    ...snapshot,
    containers,
    activeProjectId,
    focusedTerminalId: snapshot.focusedTerminalId === paneId ? null : snapshot.focusedTerminalId,
    fullscreenContainerId:
      snapshot.fullscreenContainerId && remaining.has(snapshot.fullscreenContainerId)
        ? snapshot.fullscreenContainerId
        : null,
    workspaceGridLayout: droppedContainer ? undefined : snapshot.workspaceGridLayout,
  }
}

/**
 * The tab after a pane of `projectId` joined it. A project tab of that project, a group tab whose
 * group holds the project, and the pane's own terminal tab keep their identity; anything else
 * becomes a composition.
 */
export function tabAfterPaneAdded(args: {
  tab: WorkspaceTab
  snapshot: WorkspaceViewSnapshot
  projectId: string
  paneId: string
  groupHasProject: boolean
  projects: Project[]
  now: number
}): WorkspaceTab {
  const { tab, snapshot, projectId, paneId, groupHasProject, projects, now } = args
  const keeps =
    (tab.kind === 'project' && tab.sourceId === projectId) ||
    (tab.kind === 'group' && groupHasProject) ||
    (tab.kind === 'terminal' && tab.sourceId === paneId)
  if (keeps) return { ...tab, snapshot, updatedAt: now }
  return asComposition(tab, snapshot, projects, now)
}

/**
 * The tab after a pane left it, or null when nothing is left to show. A terminal tab loses its
 * identity once its own pane leaves; a composition is relabelled.
 */
export function tabAfterPaneRemoved(args: {
  tab: WorkspaceTab
  snapshot: WorkspaceViewSnapshot
  paneId: string
  projects: Project[]
  now: number
}): WorkspaceTab | null {
  const { tab, snapshot, paneId, projects, now } = args
  if (snapshot.containers.length === 0) return null
  const lostIdentity =
    tab.kind === 'composition' || (tab.kind === 'terminal' && tab.sourceId === paneId)
  if (lostIdentity) return asComposition(tab, snapshot, projects, now)
  return { ...tab, snapshot, updatedAt: now }
}

/**
 * The tab that belongs to one project: its project tab, else a composition showing only that
 * project (a project tab becomes one once its panes are edited while it is open).
 */
export function findProjectTab(
  tabs: readonly WorkspaceTab[],
  projectId: string,
): WorkspaceTab | undefined {
  return (
    tabs.find((tab) => tab.kind === 'project' && tab.sourceId === projectId) ??
    tabs.find(
      (tab) =>
        tab.kind === 'composition' &&
        tab.snapshot.containers.length > 0 &&
        tab.snapshot.containers.every((container) => container.projectId === projectId),
    )
  )
}

/** The tab `step` places after the active one, wrapping around; null when there is no other tab. */
export function adjacentTabId(
  tabs: readonly WorkspaceTab[],
  activeTabId: string | null,
  step: TabStep,
): string | null {
  if (tabs.length < 2) return null
  const index = tabs.findIndex((tab) => tab.id === activeTabId)
  if (index === -1) return null
  return tabs[(index + step + tabs.length) % tabs.length].id
}

function asComposition(
  tab: WorkspaceTab,
  snapshot: WorkspaceViewSnapshot,
  projects: Project[],
  now: number,
): WorkspaceTab {
  return {
    ...tab,
    kind: 'composition',
    sourceId: undefined,
    sourceProjectId: undefined,
    label: compositionLabel(snapshot, projects),
    snapshot,
    updatedAt: now,
  }
}

function withPane(paneIds: readonly string[], paneId: string): string[] {
  return paneIds.includes(paneId) ? [...paneIds] : [...paneIds, paneId]
}
