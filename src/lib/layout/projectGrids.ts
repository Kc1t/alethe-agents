import type { Project, ProjectGrid, Terminal, WorkspaceContainer } from '../types'

export const DEFAULT_GRID_ID = 'default'

type GridArrangement = Pick<ProjectGrid, 'layoutMode' | 'gridLayout' | 'gridLayoutHistory'>

function arrangementOf(source: GridArrangement): GridArrangement {
  return {
    layoutMode: source.layoutMode,
    gridLayout: source.gridLayout,
    gridLayoutHistory: source.gridLayoutHistory,
  }
}

// With named grids, the Default grid is stored as the first entry, as the macOS app writes it
export function projectGrids(project: Project): ProjectGrid[] {
  return (
    project.grids ?? [
      {
        id: DEFAULT_GRID_ID,
        name: 'Default',
        collapsed: false,
        ...arrangementOf(project),
      },
    ]
  )
}

export function namedProjectGrids(project: Project): ProjectGrid[] {
  return projectGrids(project).filter((grid) => grid.id !== DEFAULT_GRID_ID)
}

export function openProjectGrids(project: Project): ProjectGrid[] {
  return namedProjectGrids(project).filter((grid) => !grid.archived)
}

export function archivedProjectGrids(project: Project): ProjectGrid[] {
  return namedProjectGrids(project).filter((grid) => grid.archived)
}

export function sidebarGridSections(project: Project): ProjectGrid[] {
  return project.gridTabs
    ? projectGrids(project).filter((grid) => !grid.archived)
    : openProjectGrids(project)
}

export function terminalsHiddenInSidebar(project: Project): Terminal[] {
  if (project.collapsed) return project.terminals
  if (project.mode === 'agentSandbox' || !hasCustomProjectGrids(project)) return []
  const shownGridIds = new Set(
    sidebarGridSections(project)
      .filter((grid) => !grid.collapsed)
      .map((grid) => grid.id),
  )
  if (!project.gridTabs) shownGridIds.add(DEFAULT_GRID_ID)
  return project.terminals.filter(
    (terminal) => !shownGridIds.has(terminal.gridId ?? DEFAULT_GRID_ID),
  )
}

/** A project has a visible grid only after the user creates one. */
export function hasCustomProjectGrids(project: Project): boolean {
  return Boolean(project.grids?.some((grid) => grid.id !== DEFAULT_GRID_ID))
}

export function activeProjectGrid(project: Project): ProjectGrid {
  const grids = projectGrids(project)
  return grids.find((grid) => grid.id === project.activeGridId) ?? grids[0]
}

export function gridTerminals(
  project: Project,
  gridId = activeProjectGrid(project).id,
): Terminal[] {
  return project.mode === 'agentSandbox'
    ? project.terminals
    : project.terminals.filter((terminal) => (terminal.gridId ?? DEFAULT_GRID_ID) === gridId)
}

export function isArchivedGridTerminal(project: Project, terminal: Terminal): boolean {
  return Boolean(
    terminal.gridId && project.grids?.some((grid) => grid.id === terminal.gridId && grid.archived),
  )
}

/** The legacy layout fields expose the selected grid to existing layout controls. */
export function selectProjectGrid(project: Project, gridId: string): Project {
  const grid = projectGrids(project).find((item) => item.id === gridId)
  if (project.mode === 'agentSandbox') return project
  if (!grid) return gridId === DEFAULT_GRID_ID ? { ...project, activeGridId: undefined } : project
  return {
    ...project,
    // Showing an archived grid restores it
    grids: grid.archived
      ? project.grids?.map((item) => (item.id === gridId ? { ...item, archived: false } : item))
      : project.grids,
    activeGridId: grid.id,
    ...arrangementOf(grid),
  }
}

function resolveActiveGridId(project: Project, named: ProjectGrid[]): string {
  const active = named.find((grid) => grid.id === project.activeGridId)
  return active && !active.archived ? active.id : DEFAULT_GRID_ID
}

function arrangementChanged(previous: Project, project: Project): boolean {
  return (
    previous.layoutMode !== project.layoutMode ||
    previous.gridLayout !== project.gridLayout ||
    previous.gridLayoutHistory !== project.gridLayoutHistory
  )
}

export function normalizeProjectGrids(project: Project, previous?: Project): Project {
  if (project.mode === 'agentSandbox') return project
  const named = (project.grids ?? []).filter((grid) => grid.id !== DEFAULT_GRID_ID)
  const storedDefault = project.grids?.find((grid) => grid.id === DEFAULT_GRID_ID)
  const showedDefault = !project.activeGridId || project.activeGridId === DEFAULT_GRID_ID
  if (named.length === 0) {
    if (!project.grids && !project.terminals.some((terminal) => terminal.gridId)) return project
    return {
      ...project,
      ...(storedDefault && !showedDefault ? arrangementOf(storedDefault) : {}),
      grids: undefined,
      activeGridId: undefined,
      terminals: project.terminals.map((terminal) =>
        terminal.gridId ? { ...terminal, gridId: undefined } : terminal,
      ),
    }
  }
  const activeGridId = resolveActiveGridId(project, named)
  const defaultGrid: ProjectGrid = storedDefault ?? {
    id: DEFAULT_GRID_ID,
    name: DEFAULT_GRID_ID,
    collapsed: false,
    ...(showedDefault ? arrangementOf(project) : { layoutMode: 'auto' }),
  }
  let grids = [defaultGrid, ...named]
  const previousActiveGridId = previous?.grids?.length
    ? (previous.activeGridId ?? DEFAULT_GRID_ID)
    : DEFAULT_GRID_ID
  if (
    previous &&
    previousActiveGridId === activeGridId &&
    project.activeGridId === previous.activeGridId &&
    arrangementChanged(previous, project)
  ) {
    grids = grids.map((grid) =>
      grid.id === activeGridId ? { ...grid, ...arrangementOf(project) } : grid,
    )
  }
  const known = new Set(grids.map((grid) => grid.id))
  const previousIds = new Set(previous?.terminals.map((terminal) => terminal.id))
  const terminals = project.terminals.map((terminal) => {
    let gridId = terminal.gridId
    if (!gridId && previous && !previousIds.has(terminal.id)) gridId = activeGridId
    if (gridId && !known.has(gridId)) gridId = undefined
    if (terminal.gsdSyncViewer) {
      const owner = project.terminals.find(
        (item) => item.worktreeAgentId && item.cwd === terminal.cwd,
      )
      if (owner) gridId = owner.gridId
    }
    if (gridId === DEFAULT_GRID_ID) gridId = undefined
    return terminal.gridId === gridId ? terminal : { ...terminal, gridId }
  })
  return selectProjectGrid({ ...project, grids, terminals }, activeGridId)
}

export function projectGridContainer(
  project: Project,
  gridId = activeProjectGrid(project).id,
): WorkspaceContainer {
  const grid =
    projectGrids(project).find((item) => item.id === gridId) ?? activeProjectGrid(project)
  return {
    projectId: project.id,
    gridId:
      project.mode === 'agentSandbox' || (grid.id === DEFAULT_GRID_ID && !project.grids?.length)
        ? undefined
        : grid.id,
    paneIds: gridTerminals(project, grid.id).map((terminal) => terminal.id),
    internalLayout: grid.layoutMode,
    collapsed: false,
    size: 0,
    lastUsedAt: Date.now(),
  }
}

// Default stays first; `beforeId` null moves the grid to the end
export function reorderProjectGrids(
  grids: ProjectGrid[],
  gridId: string,
  beforeId: string | null,
): ProjectGrid[] {
  const moving = grids.find((grid) => grid.id === gridId)
  if (!moving || moving.id === DEFAULT_GRID_ID || gridId === beforeId) return grids
  const rest = grids.filter((grid) => grid.id !== gridId)
  const target = beforeId === null ? -1 : rest.findIndex((grid) => grid.id === beforeId)
  const index =
    target === -1 ? rest.length : Math.max(target, rest[0]?.id === DEFAULT_GRID_ID ? 1 : 0)
  const reordered = [...rest.slice(0, index), moving, ...rest.slice(index)]
  return reordered.every((grid, position) => grid === grids[position]) ? grids : reordered
}

/** Move inseparable pane blocks and their worktree viewers together. */
export function relatedGridPaneIds(project: Project, terminalId: string): Set<string> {
  const ids = new Set([terminalId])
  let size = 0
  while (size !== ids.size) {
    size = ids.size
    for (const group of project.paneGroups ?? []) {
      if (group.paneIds.some((id) => ids.has(id))) group.paneIds.forEach((id) => ids.add(id))
    }
    for (const owner of project.terminals) {
      if (!owner.worktreeAgentId) continue
      const viewers = project.terminals.filter(
        (item) => item.gsdSyncViewer && item.cwd === owner.cwd,
      )
      if (ids.has(owner.id) || viewers.some((item) => ids.has(item.id))) {
        ids.add(owner.id)
        viewers.forEach((item) => ids.add(item.id))
      }
    }
  }
  return ids
}
