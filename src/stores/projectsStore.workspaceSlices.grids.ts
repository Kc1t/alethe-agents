/** Named project-grid actions of the workspace slice. */
import { nanoid } from 'nanoid'

import { LOCALES, translate } from '../lib/i18n'
import {
  activeProjectGrid,
  DEFAULT_GRID_ID,
  gridTerminals,
  namedProjectGrids,
  normalizeProjectGrids,
  projectGridContainer,
  projectGrids,
  relatedGridPaneIds,
  reorderProjectGrids,
  selectProjectGrid,
} from '../lib/layout/projectGrids'
import { isOrchestratorShellPty } from '../lib/orchestrator/orchestratorShells'
import type { WorkspaceTab, WorkspaceViewSnapshot } from '../lib/types'
import {
  captureWorkspaceSnapshot,
  sanitizeWorkspaceSnapshot,
} from '../lib/workspace/workspaceNavigation'
import type { ProjectsState } from './projectsStore'
import type { WorkspaceSliceCtx } from './projectsStore.workspaceSlices'

type ProjectGridsSlice = Pick<
  ProjectsState,
  | 'createProjectGrid'
  | 'renameProjectGrid'
  | 'toggleProjectGridCollapsed'
  | 'openProjectGrid'
  | 'showProjectGrid'
  | 'moveTerminalToGrid'
  | 'deleteProjectGrid'
  | 'archiveProjectGrid'
  | 'moveProjectGrid'
  | 'setProjectGridTabHidden'
  | 'showHiddenProjectGridTabs'
  | 'setProjectGridTabs'
>

export function createProjectGridsSlice({
  get,
  update,
  updateProject,
  navigationUpdate,
  makeSnapshot,
  applyTabNavigation,
}: WorkspaceSliceCtx): ProjectGridsSlice {
  return {
    openProjectGrid: (projectId, gridId) =>
      navigationUpdate((state) => {
        const original = state.projects.find((item) => item.id === projectId)
        if (!original || !projectGrids(original).some((grid) => grid.id === gridId)) return
        const project = selectProjectGrid(normalizeProjectGrids(original), gridId)
        const projects = state.projects.map((item) => (item.id === projectId ? project : item))
        const base = { ...state, projects }
        const existing = state.workspace.tabs.find(
          (tab) => tab.kind === 'project' && tab.sourceId === projectId,
        )
        const snapshot = makeSnapshot(
          base,
          [projectGridContainer(project, gridId)],
          projectId,
          null,
          null,
          { workspaceGridLayout: undefined, workspaceFlat: false, fullscreenContainerId: null },
        )
        const now = Date.now()
        const tab: WorkspaceTab = {
          ...existing,
          id: existing?.id ?? nanoid(),
          kind: 'project',
          sourceId: projectId,
          label: project.name,
          color: project.color,
          iconUrl: project.iconUrl,
          snapshot,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        }
        return { ...applyTabNavigation(base, tab, { addTab: true }), projects }
      }),

    createProjectGrid: (projectId, rawName, options) => {
      const project = get().projects.find((item) => item.id === projectId)
      const name = rawName.trim()
      if (!project || project.mode === 'agentSandbox' || !validGridName(project, name)) return null
      const id = nanoid()
      updateProject(projectId, (item) => ({
        ...item,
        collapsed: options?.background ? item.collapsed : false,
        grids: [...(item.grids ?? []), { id, name, collapsed: false, layoutMode: 'auto' }],
      }))
      if (!options?.background) get().openProjectGrid(projectId, id)
      return id
    },

    renameProjectGrid: (projectId, gridId, rawName) => {
      const project = get().projects.find((item) => item.id === projectId)
      const name = rawName.trim()
      if (!project || gridId === DEFAULT_GRID_ID || !validGridName(project, name, gridId))
        return false
      if (!projectGrids(project).some((grid) => grid.id === gridId)) return false
      updateProject(projectId, (item) => ({
        ...item,
        grids: projectGrids(item).map((grid) => (grid.id === gridId ? { ...grid, name } : grid)),
      }))
      return true
    },

    toggleProjectGridCollapsed: (projectId, gridId) =>
      updateProject(projectId, (project) => ({
        ...project,
        grids: projectGrids(project).map((grid) =>
          grid.id === gridId ? { ...grid, collapsed: !grid.collapsed } : grid,
        ),
      })),

    moveTerminalToGrid: (projectId, terminalId, gridId) =>
      navigationUpdate((state) => {
        const project = state.projects.find((item) => item.id === projectId)
        if (
          !project ||
          (gridId !== DEFAULT_GRID_ID && !projectGrids(project).some((grid) => grid.id === gridId))
        )
          return
        const ids = relatedGridPaneIds(project, terminalId)
        const projects = state.projects.map((item) =>
          item.id !== projectId
            ? item
            : {
                ...item,
                terminals: item.terminals.map((terminal) =>
                  ids.has(terminal.id)
                    ? { ...terminal, gridId: gridId === DEFAULT_GRID_ID ? undefined : gridId }
                    : terminal,
                ),
              },
        )
        return { projects, workspace: refreshGridMembership(state, projects, projectId) }
      }),

    deleteProjectGrid: async (projectId, gridId, mode) => {
      const project = get().projects.find((item) => item.id === projectId)
      if (
        !project ||
        gridId === DEFAULT_GRID_ID ||
        !projectGrids(project).some((grid) => grid.id === gridId)
      )
        return
      if (mode === 'delete') {
        for (const terminal of gridTerminals(project, gridId)) {
          await get().deleteTerminalWithWorktreeCleanup(projectId, terminal.id)
        }
      }
      navigationUpdate((state) => {
        const projects = state.projects.map((item) => {
          if (item.id !== projectId) return item
          const next = {
            ...item,
            grids: (item.grids ?? []).filter((grid) => grid.id !== gridId),
            terminals: item.terminals.map((terminal) =>
              terminal.gridId === gridId ? { ...terminal, gridId: undefined } : terminal,
            ),
          }
          return selectProjectGrid(
            next,
            item.activeGridId === gridId ? DEFAULT_GRID_ID : activeProjectGrid(next).id,
          )
        })
        return { projects, workspace: refreshGridMembership(state, projects, projectId) }
      })
    },

    showProjectGrid: (projectId, gridId) => {
      if (!get().workspace.containers.some((container) => container.projectId === projectId)) {
        get().openProjectGrid(projectId, gridId)
        return
      }
      update((state) => showGridInContainer(state, projectId, gridId))
    },

    archiveProjectGrid: (projectId, gridId) => {
      const project = get().projects.find((item) => item.id === projectId)
      const grid = project && namedProjectGrids(project).find((item) => item.id === gridId)
      if (!project || !grid || grid.archived) return
      const ptyIds = gridTerminals(project, gridId)
        .flatMap((terminal) => terminal.tabs.flatMap((tab) => (tab.ptyId ? [tab.ptyId] : [])))
        .filter((id) => !isOrchestratorShellPty(id))
      update((state) => {
        const projects = state.projects.map((item) =>
          item.id === projectId
            ? {
                ...item,
                grids: item.grids?.map((entry) =>
                  entry.id === gridId ? { ...entry, archived: true } : entry,
                ),
              }
            : item,
        )
        const shown = state.workspace.containers.some(
          (container) => container.projectId === projectId && container.gridId === gridId,
        )
        return shown
          ? showGridInContainer({ ...state, projects }, projectId, DEFAULT_GRID_ID)
          : { projects }
      })
      if (ptyIds.length)
        void import('../lib/tauri').then(({ suspendPty }) =>
          Promise.allSettled(ptyIds.map((id) => suspendPty(id))),
        )
    },

    moveProjectGrid: (projectId, gridId, beforeId) =>
      updateProject(projectId, (project) =>
        project.grids
          ? { ...project, grids: reorderProjectGrids(project.grids, gridId, beforeId) }
          : project,
      ),

    setProjectGridTabHidden: (projectId, gridId, hidden) => {
      updateProject(projectId, (project) => ({
        ...project,
        grids: project.grids?.map((grid) =>
          grid.id === gridId && gridId !== DEFAULT_GRID_ID
            ? { ...grid, tabHidden: hidden || undefined }
            : grid,
        ),
      }))
      const project = get().projects.find((item) => item.id === projectId)
      if (hidden && project && activeProjectGrid(project).id === gridId)
        get().showProjectGrid(projectId, DEFAULT_GRID_ID)
    },

    showHiddenProjectGridTabs: (projectId) =>
      updateProject(projectId, (project) => ({
        ...project,
        grids: project.grids?.map((grid) =>
          grid.tabHidden ? { ...grid, tabHidden: undefined } : grid,
        ),
      })),

    setProjectGridTabs: (projectId, enabled) =>
      updateProject(projectId, (project) =>
        project.mode === 'agentSandbox' ? project : { ...project, gridTabs: enabled || undefined },
      ),
  }
}

function validGridName(
  project: import('../lib/types').Project,
  name: string,
  exceptId?: string,
): boolean {
  const key = name.toLocaleLowerCase()
  return (
    Boolean(name) &&
    // The default grid's name in every language, so no locale can create a second one.
    !LOCALES.some(
      (locale) => translate(locale.id, 'projectGrid.default').toLocaleLowerCase() === key,
    ) &&
    !projectGrids(project).some(
      (grid) => grid.id !== exceptId && grid.name.toLocaleLowerCase() === key,
    )
  )
}

function showGridInContainer(
  state: ProjectsState,
  projectId: string,
  gridId: string,
): Partial<ProjectsState> | undefined {
  const project = state.projects.find((item) => item.id === projectId)
  if (!project || !projectGrids(project).some((grid) => grid.id === gridId)) return
  const selected = selectProjectGrid(project, gridId)
  const {
    gridId: containerGridId,
    paneIds,
    internalLayout,
  } = projectGridContainer(selected, gridId)
  return {
    activeProjectId: projectId,
    projects: state.projects.map((item) => (item.id === projectId ? selected : item)),
    workspace: {
      ...state.workspace,
      containers: state.workspace.containers.map((container) =>
        container.projectId === projectId
          ? { ...container, gridId: containerGridId, paneIds, internalLayout, collapsed: false }
          : container,
      ),
    },
  }
}

function refreshGridMembership(
  state: ProjectsState,
  projects: ProjectsState['projects'],
  projectId: string,
): ProjectsState['workspace'] {
  const refresh = (snapshot: WorkspaceViewSnapshot) =>
    sanitizeWorkspaceSnapshot(
      {
        ...snapshot,
        containers: snapshot.containers.map((container) => {
          if (container.projectId !== projectId || !container.gridId) return container
          const project = projects.find((item) => item.id === projectId)!
          const gridId = projectGrids(project).some((grid) => grid.id === container.gridId)
            ? container.gridId
            : DEFAULT_GRID_ID
          if (gridId === DEFAULT_GRID_ID && !project.grids?.length) {
            return {
              ...container,
              gridId: undefined,
              paneIds: project.terminals.map((terminal) => terminal.id),
            }
          }
          return {
            ...container,
            gridId,
            paneIds: gridTerminals(project, gridId).map((terminal) => terminal.id),
          }
        }),
      },
      projects,
    )
  const live = refresh(
    captureWorkspaceSnapshot({
      containers: state.workspace.containers,
      activeProjectId: state.activeProjectId,
      activeGroupId: state.workspace.activeGroupId,
      focusedTerminalId: state.workspace.focusedTerminalId,
      preferences: state.preferences,
    }),
  )
  return {
    ...state.workspace,
    containers: live.containers,
    focusedTerminalId: live.focusedTerminalId,
    tabs: state.workspace.tabs.map((tab) => ({ ...tab, snapshot: refresh(tab.snapshot) })),
    closedTabs: state.workspace.closedTabs?.map((tab) => ({
      ...tab,
      snapshot: refresh(tab.snapshot),
    })),
    history: state.workspace.history.map((entry) => ({
      ...entry,
      snapshot: refresh(entry.snapshot),
    })),
  }
}
