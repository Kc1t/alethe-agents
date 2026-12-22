import { activeProjectGrid, DEFAULT_GRID_ID, projectGridContainer } from '../layout/projectGrids'
import type { Project, ProjectsFile, Terminal, WorkspaceContainer } from '../types'

type WorkspaceState = ProjectsFile['workspace']

/**
 * Adds a terminal opened in the background to every place that already shows its grid, and opens
 * nothing: the person keeps looking at what they were looking at. `project` already holds it.
 */
export function showWhereItsGridIsOpen(
  workspace: WorkspaceState,
  project: Project,
  terminal: Terminal,
): WorkspaceState {
  const gridId = terminal.gridId ?? activeProjectGrid(project).id

  const withPane = (containers: WorkspaceContainer[], isProjectTab: boolean) => {
    const shown = containers.find((container) => container.projectId === project.id)
    if (!shown) {
      // The tab of a project that had no terminals yet has nothing to show it in.
      return isProjectTab && project.terminals.length === 1
        ? [...containers, projectGridContainer(project, gridId)]
        : containers
    }
    if ((shown.gridId ?? DEFAULT_GRID_ID) !== gridId) return containers
    return containers.map((container) =>
      container === shown
        ? { ...container, paneIds: [...container.paneIds, terminal.id] }
        : container,
    )
  }

  const activeTab = workspace.tabs.find((tab) => tab.id === workspace.activeTabId)
  const isActiveProjectTab = activeTab?.kind === 'project' && activeTab.sourceId === project.id
  // A tab opened for a single terminal shows just that one.
  const containers =
    activeTab?.kind === 'terminal'
      ? workspace.containers
      : withPane(workspace.containers, isActiveProjectTab)
  return {
    ...workspace,
    containers,
    tabs: workspace.tabs.map((tab) => {
      if (tab === activeTab) return { ...tab, snapshot: { ...tab.snapshot, containers } }
      if (tab.kind !== 'project' || tab.sourceId !== project.id) return tab
      return {
        ...tab,
        snapshot: { ...tab.snapshot, containers: withPane(tab.snapshot.containers, true) },
      }
    }),
  }
}
