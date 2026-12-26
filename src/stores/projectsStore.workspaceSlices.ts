/** Workspace and navigation actions extracted from the main store. */
import { nanoid } from 'nanoid'

import {
  activeProjectGrid,
  DEFAULT_GRID_ID,
  projectGridContainer,
} from '../lib/layout/projectGrids'
import {
  newContainer,
  rememberProjectTab,
  rememberWorkspaceTab,
  touchTerminalUsage,
} from '../lib/terminals/terminalFactory'
import type {
  Preferences,
  WorkspaceContainer,
  WorkspaceTab,
  WorkspaceViewSnapshot,
} from '../lib/types'
import {
  compositionLabel,
  replaceCurrentHistorySnapshot,
} from '../lib/workspace/workspaceNavigation'
import type { ProjectsState } from './projectsStore'
import { collectGroupProjectIds } from './projectsStore.migrations'
import type { SliceCtx } from './projectsStore.slices'
import { createProjectGridsSlice } from './projectsStore.workspaceSlices.grids'
import { createWorkspaceLayoutSlice } from './projectsStore.workspaceSlices.layout'
import { createWorkspaceTabsSlice } from './projectsStore.workspaceSlices.tabs'
import { createOpenTogetherSlice } from './projectsStore.workspaceSlices.together'

export type WorkspaceSliceCtx = SliceCtx & {
  navigationUpdate: (mutator: (state: ProjectsState) => Partial<ProjectsState> | void) => void
  makeSnapshot: (
    state: ProjectsState,
    containers: WorkspaceContainer[],
    activeProjectId: string | null,
    activeGroupId: string | null,
    focusedTerminalId?: string | null,
    visual?: Partial<
      Pick<Preferences, 'workspaceFlat' | 'fullscreenContainerId' | 'workspaceGridLayout'>
    >,
  ) => WorkspaceViewSnapshot
  applyTabNavigation: (
    state: ProjectsState,
    tab: WorkspaceTab,
    options?: { addTab?: boolean; pushHistory?: boolean },
  ) => Partial<ProjectsState>
  appendSnapshotToActive: (
    state: ProjectsState,
    incomingSnapshot: WorkspaceViewSnapshot,
  ) => Partial<ProjectsState> | undefined
}

type WorkspaceSlice = Pick<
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
  | 'setActiveProject'
  | 'setActiveProjectOnly'
  | 'rememberWorkspaceGroupTab'
  | 'closeWorkspaceTab'
  | 'openGroupScope'
  | 'openProjectWorkspace'
  | 'addProjectToWorkspace'
  | 'openGroupWorkspace'
  | 'openTerminalWorkspace'
  | 'addTerminalToWorkspace'
  | 'openTerminalsTogether'
  | 'addWorkspaceTabToCurrent'
  | 'focusWorkspaceTerminal'
  | 'activateWorkspaceTab'
  | 'toggleWorkspaceTabPinned'
  | 'moveWorkspaceTab'
  | 'renameWorkspaceTab'
  | 'closeSavedWorkspaceTab'
  | 'reopenClosedWorkspaceTab'
  | 'navigateWorkspaceHistory'
  | 'toggleProjectCollapsed'
  | 'setLayoutMode'
  | 'setProjectGridLayout'
  | 'setGroupLayoutMode'
  | 'setGroupGridLayout'
  | 'setWorkspaceGridLayout'
>

export function createWorkspaceSlice(ctx: WorkspaceSliceCtx): WorkspaceSlice {
  const {
    get,
    update,
    navigationUpdate,
    makeSnapshot,
    applyTabNavigation,
    appendSnapshotToActive,
  } = ctx
  return {
    ...createProjectGridsSlice(ctx),
    ...createWorkspaceTabsSlice(ctx),
    ...createWorkspaceLayoutSlice(ctx),
    ...createOpenTogetherSlice(ctx),

    setActiveProject: (id) =>
      update((state) => {
        if (!id) return { activeProjectId: null }
        const target = state.projects.find((p) => p.id === id)
        if (!target) return { activeProjectId: id }
        const now = Date.now()

        const existing = state.workspace.containers.find((c) => c.projectId === id)
        if (target.terminals.length === 0) {
          return {
            activeProjectId: id,
            workspace: {
              ...state.workspace,
              recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, id),
              recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
                kind: 'project',
                id,
              }),
            },
          }
        }
        const containers = existing
          ? state.workspace.containers.map((c) =>
              c.projectId === id ? { ...c, lastUsedAt: now, collapsed: false } : c,
            )
          : [...state.workspace.containers, projectGridContainer(target)]
        return {
          activeProjectId: id,
          workspace: {
            ...state.workspace,
            containers,
            recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, id),
            recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
              kind: 'project',
              id,
            }),
          },
        }
      }),

    setActiveProjectOnly: (id) =>
      update((state) => {
        if (state.activeProjectId === id) return
        return {
          activeProjectId: id,
          workspace: id
            ? {
                ...state.workspace,
                recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, id),
                recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
                  kind: 'project',
                  id,
                }),
              }
            : state.workspace,
        }
      }),

    rememberWorkspaceGroupTab: (groupId) =>
      update((state) => ({
        workspace: {
          ...state.workspace,
          recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
            kind: 'group',
            id: groupId,
          }),
        },
      })),

    closeWorkspaceTab: (tab) =>
      update((state) => ({
        workspace: {
          ...state.workspace,
          recentProjectIds:
            tab.kind === 'project'
              ? (state.workspace.recentProjectIds ?? []).filter((id) => id !== tab.id)
              : state.workspace.recentProjectIds,
          recentTabs: (state.workspace.recentTabs ?? []).filter(
            (item) => !(item.kind === tab.kind && item.id === tab.id),
          ),
        },
      })),

    openGroupScope: (groupId, mode = 'append') =>
      update((state) => {
        const projectIds = collectGroupProjectIds(groupId, state.groups)
        const projectsInScope = state.projects.filter((p) => projectIds.has(p.id))
        const openableProjects = projectsInScope.filter((p) => p.terminals.length > 0)
        if (openableProjects.length === 0) {
          return {
            activeProjectId: projectsInScope[0]?.id ?? state.activeProjectId,
            workspace: {
              ...state.workspace,
              recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
                kind: 'group',
                id: groupId,
              }),
            },
          }
        }

        const containers = [...state.workspace.containers]
        for (const project of openableProjects) {
          const existingIndex = containers.findIndex((c) => c.projectId === project.id)
          if (existingIndex === -1) {
            containers.push(projectGridContainer(project))
          }
        }
        const nextContainers =
          mode === 'only' ? containers.filter((c) => projectIds.has(c.projectId)) : containers

        return {
          activeProjectId: openableProjects[0].id,
          workspace: {
            ...state.workspace,
            containers: nextContainers,
            recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
              kind: 'group',
              id: groupId,
            }),
          },
        }
      }),

    openProjectWorkspace: (projectId) => {
      const project = get().projects.find((item) => item.id === projectId)
      if (project) get().openProjectGrid(projectId, activeProjectGrid(project).id)
    },

    addProjectToWorkspace: (projectId) => {
      if (!get().workspace.activeTabId) {
        get().openProjectWorkspace(projectId)
        return
      }
      navigationUpdate((state) => {
        const project = state.projects.find((item) => item.id === projectId)
        if (!project) return
        return appendSnapshotToActive(
          state,
          makeSnapshot(state, [projectGridContainer(project)], project.id, null),
        )
      })
    },

    openGroupWorkspace: (groupId, mode = 'append') => {
      if (mode === 'append' && get().workspace.activeTabId) {
        navigationUpdate((state) => {
          const activeTab = state.workspace.tabs.find(
            (tab) => tab.id === state.workspace.activeTabId,
          )
          if (!activeTab) return
          const projectIds = collectGroupProjectIds(groupId, state.groups)
          const toAdd = state.projects.filter(
            (project) => projectIds.has(project.id) && project.terminals.length > 0,
          )
          if (toAdd.length === 0) return
          const containers = [...state.workspace.containers]
          for (const project of toAdd) {
            if (!containers.some((c) => c.projectId === project.id)) {
              containers.push(projectGridContainer(project))
            }
          }

          const snapshot = makeSnapshot(state, containers, toAdd[0].id, null, null, {
            workspaceGridLayout: undefined,
            workspaceFlat: false,
            fullscreenContainerId: null,
          })
          const updatedTab: WorkspaceTab = {
            ...activeTab,
            kind: 'composition',
            sourceId: undefined,
            sourceProjectId: undefined,
            label: compositionLabel(snapshot, state.projects),
            snapshot,
            updatedAt: Date.now(),
          }
          return {
            activeProjectId: toAdd[0].id,
            preferences: {
              ...state.preferences,
              workspaceGridLayout: undefined,
              workspaceFlat: false,
              fullscreenContainerId: null,
            },
            workspace: {
              ...state.workspace,
              containers,
              activeGroupId: null,
              tabs: state.workspace.tabs.map((tab) =>
                tab.id === updatedTab.id ? updatedTab : tab,
              ),
              history: replaceCurrentHistorySnapshot(
                state.workspace.history,
                state.workspace.historyIndex,
                updatedTab,
              ),
              recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
                kind: 'group',
                id: groupId,
              }),
            },
          }
        })
        return
      }
      navigationUpdate((state) => {
        const existing = state.workspace.tabs.find(
          (tab) => tab.kind === 'group' && tab.sourceId === groupId,
        )
        if (existing)
          return applyTabNavigation(
            state,
            {
              ...existing,
              snapshot: {
                ...existing.snapshot,
                containers: existing.snapshot.containers.map((container) => {
                  const project = state.projects.find((item) => item.id === container.projectId)
                  return project ? { ...container, ...projectGridContainer(project) } : container
                }),
              },
            },
            { addTab: true },
          )
        const group = state.groups.find((item) => item.id === groupId)
        if (!group) return
        const projectIds = collectGroupProjectIds(groupId, state.groups)
        const scopedProjects = state.projects.filter(
          (project) => projectIds.has(project.id) && project.terminals.length > 0,
        )
        const containers = scopedProjects.map((project) => projectGridContainer(project))
        const snapshot = makeSnapshot(
          state,
          containers,
          scopedProjects[0]?.id ?? null,
          group.id,
          null,
          {
            workspaceGridLayout: group.gridLayout,
            workspaceFlat: false,
            fullscreenContainerId: null,
          },
        )
        const now = Date.now()
        const tab: WorkspaceTab = {
          id: nanoid(),
          kind: 'group',
          sourceId: group.id,
          label: group.name,
          color: group.color,
          iconUrl: group.iconUrl,
          snapshot,
          createdAt: now,
          updatedAt: now,
        }
        return applyTabNavigation(state, tab, { addTab: true })
      })
    },

    openTerminalWorkspace: (projectId, terminalId) =>
      navigationUpdate((state) => {
        const existing = state.workspace.tabs.find(
          (tab) =>
            tab.kind === 'terminal' &&
            tab.sourceId === terminalId &&
            tab.sourceProjectId === projectId,
        )
        const project = state.projects.find((item) => item.id === projectId)
        const terminal = project?.terminals.find((item) => item.id === terminalId)
        if (!project || !terminal) return
        const projects = state.projects.map((item) =>
          item.id !== projectId
            ? item
            : {
                ...item,
                terminals: item.terminals.map((tab) =>
                  tab.id === terminalId ? touchTerminalUsage(tab) : tab,
                ),
              },
        )
        if (existing) {
          const nextState = { ...state, projects } as ProjectsState
          return { projects, ...applyTabNavigation(nextState, existing) }
        }
        const snapshot = makeSnapshot(
          { ...state, projects } as ProjectsState,
          [newContainer(project.id, [terminal.id], project.layoutMode)],
          project.id,
          null,
          terminal.id,
          { workspaceGridLayout: undefined, workspaceFlat: false, fullscreenContainerId: null },
        )
        const now = Date.now()
        const tab: WorkspaceTab = {
          id: nanoid(),
          kind: 'terminal',
          sourceId: terminal.id,
          sourceProjectId: project.id,
          label: terminal.name,
          color: project.color,
          iconUrl: project.iconUrl,
          snapshot,
          createdAt: now,
          updatedAt: now,
        }
        return {
          projects,
          ...applyTabNavigation({ ...state, projects } as ProjectsState, tab, { addTab: true }),
        }
      }),

    addTerminalToWorkspace: (projectId, terminalId) => {
      if (!get().workspace.activeTabId) {
        get().openTerminalWorkspace(projectId, terminalId)
        return
      }
      navigationUpdate((state) => {
        const project = state.projects.find((item) => item.id === projectId)
        const terminal = project?.terminals.find((item) => item.id === terminalId)
        if (!project || !terminal) return
        const projects = state.projects.map((item) =>
          item.id !== projectId
            ? item
            : {
                ...item,
                terminals: item.terminals.map((tab) =>
                  tab.id === terminalId ? touchTerminalUsage(tab) : tab,
                ),
              },
        )
        return {
          projects,
          ...appendSnapshotToActive(
            { ...state, projects } as ProjectsState,
            makeSnapshot(
              { ...state, projects } as ProjectsState,
              [newContainer(project.id, [terminal.id], project.layoutMode)],
              project.id,
              null,
              terminal.id,
            ),
          ),
        }
      })
    },

    addWorkspaceTabToCurrent: (tabId) => {
      const current = get()
      if (!current.workspace.activeTabId) {
        get().activateWorkspaceTab(tabId)
        return
      }
      navigationUpdate((state) => {
        const tab = state.workspace.tabs.find((item) => item.id === tabId)
        if (!tab || tab.id === state.workspace.activeTabId) return
        return appendSnapshotToActive(state, tab.snapshot)
      })
    },

    focusWorkspaceTerminal: (projectId, terminalId) => {
      const project = get().projects.find((item) => item.id === projectId)
      const terminal = project?.terminals.find((item) => item.id === terminalId)
      const visible = get().workspace.containers.some(
        (container) => container.projectId === projectId && container.paneIds.includes(terminalId),
      )
      if (project && terminal && !visible)
        get().openProjectGrid(projectId, terminal.gridId ?? DEFAULT_GRID_ID)
      navigationUpdate((state) => {
        const container = state.workspace.containers.find(
          (item) => item.projectId === projectId && item.paneIds.includes(terminalId),
        )
        if (!container) return
        const activeTab = state.workspace.tabs.find((tab) => tab.id === state.workspace.activeTabId)
        if (!activeTab) return { activeProjectId: projectId }
        const projects = state.projects.map((project) =>
          project.id !== projectId
            ? project
            : {
                ...project,
                terminals: project.terminals.map((terminal) =>
                  terminal.id === terminalId ? touchTerminalUsage(terminal) : terminal,
                ),
              },
        )
        const snapshot = makeSnapshot(
          { ...state, projects } as ProjectsState,
          state.workspace.containers,
          projectId,
          state.workspace.activeGroupId,
          terminalId,
        )
        const updatedTab = { ...activeTab, snapshot, updatedAt: Date.now() }
        return {
          activeProjectId: projectId,
          projects,
          workspace: {
            ...state.workspace,
            focusedTerminalId: terminalId,
            tabs: state.workspace.tabs.map((tab) => (tab.id === updatedTab.id ? updatedTab : tab)),
            history: replaceCurrentHistorySnapshot(
              state.workspace.history,
              state.workspace.historyIndex,
              updatedTab,
            ),
          },
        }
      })
    },
  }
}
