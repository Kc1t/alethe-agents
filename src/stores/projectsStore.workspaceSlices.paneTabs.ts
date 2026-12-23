/** Workspace-tab actions that place one pane: a new pane's own project tab, and moves between tabs. */
import { nanoid } from 'nanoid'

import { DEFAULT_GRID_ID, projectGridContainer } from '../lib/layout/projectGrids'
import {
  newContainer,
  rememberProjectTab,
  rememberWorkspaceTab,
} from '../lib/terminals/terminalFactory'
import type { Project, Terminal, WorkspaceTab } from '../lib/types'
import { focusedPaneOnScreen } from '../lib/workspace/paneFocus'
import {
  addPaneToSnapshot,
  adjacentTabId,
  findProjectTab,
  removePaneFromSnapshot,
  tabAfterPaneAdded,
  tabAfterPaneRemoved,
  type TabStep,
} from '../lib/workspace/paneTabMoves'
import {
  replaceCurrentHistorySnapshot,
  sanitizeWorkspaceSnapshot,
} from '../lib/workspace/workspaceNavigation'
import type { ProjectsState } from './projectsStore'
import { collectGroupProjectIds } from './projectsStore.migrations'
import type { WorkspaceSliceCtx } from './projectsStore.workspaceSlices'
import { useUiStore } from './uiStore'

type PaneTabsSlice = Pick<
  ProjectsState,
  | 'openPaneInProjectTab'
  | 'movePaneToTab'
  | 'movePaneToNewTab'
  | 'moveFocusedPaneToNextTab'
  | 'moveFocusedPaneToPreviousTab'
>

type MoveTarget = { tabId: string } | { newTab: true }

const VISUAL_RESET = {
  workspaceGridLayout: undefined,
  workspaceFlat: false,
  fullscreenContainerId: null,
} as const

function paneOf(
  state: ProjectsState,
  projectId: string,
  paneId: string,
): { project: Project; pane: Terminal } | null {
  const project = state.projects.find((item) => item.id === projectId)
  const pane = project?.terminals.find((item) => item.id === paneId)
  return project && pane ? { project, pane } : null
}

function replaceTab(tabs: WorkspaceTab[], tab: WorkspaceTab): WorkspaceTab[] {
  return tabs.map((item) => (item.id === tab.id ? tab : item))
}

export function createPaneTabsSlice(ctx: WorkspaceSliceCtx): PaneTabsSlice {
  const { get, navigationUpdate, makeSnapshot, applyTabNavigation } = ctx

  /** The workspace with the pane taken out of the open tab; a tab left empty is dropped. */
  const detachFromOpenTab = (
    state: ProjectsState,
    projectId: string,
    paneId: string,
  ): ProjectsState['workspace'] => {
    const { workspace } = state
    const activeTab = workspace.tabs.find((tab) => tab.id === workspace.activeTabId)
    const shown = workspace.containers.some(
      (container) => container.projectId === projectId && container.paneIds.includes(paneId),
    )
    if (!activeTab || !shown) return workspace
    const live = makeSnapshot(
      state,
      workspace.containers,
      state.activeProjectId,
      workspace.activeGroupId,
      workspace.focusedTerminalId,
    )
    const source = tabAfterPaneRemoved({
      tab: activeTab,
      snapshot: removePaneFromSnapshot(live, paneId),
      paneId,
      projects: state.projects,
      now: Date.now(),
    })
    if (source) {
      return {
        ...workspace,
        tabs: replaceTab(workspace.tabs, source),
        history: replaceCurrentHistorySnapshot(workspace.history, workspace.historyIndex, source),
      }
    }
    const history = workspace.history.filter((entry) => entry.tabId !== activeTab.id)
    return {
      ...workspace,
      tabs: workspace.tabs.filter((tab) => tab.id !== activeTab.id),
      history,
      historyIndex: history.length - 1,
    }
  }

  const movePane = (projectId: string, paneId: string, target: MoveTarget) =>
    navigationUpdate((state) => {
      const found = paneOf(state, projectId, paneId)
      if (!found) return
      const { project, pane } = found
      const ownTab = state.workspace.tabs.find(
        (tab) =>
          tab.kind === 'terminal' && tab.sourceId === paneId && tab.sourceProjectId === projectId,
      )
      const targetId = 'tabId' in target ? target.tabId : ownTab?.id
      if (targetId && targetId === state.workspace.activeTabId) return
      if ('tabId' in target && !state.workspace.tabs.some((tab) => tab.id === target.tabId)) return

      const workspace = detachFromOpenTab(state, projectId, paneId)
      const base: ProjectsState = { ...state, workspace }
      const now = Date.now()
      const existing = targetId ? workspace.tabs.find((tab) => tab.id === targetId) : undefined
      const targetTab: WorkspaceTab = existing ?? {
        id: nanoid(),
        kind: 'terminal',
        sourceId: pane.id,
        sourceProjectId: project.id,
        label: pane.name,
        color: project.color,
        iconUrl: project.iconUrl,
        snapshot: makeSnapshot(base, [], project.id, null, pane.id, VISUAL_RESET),
        createdAt: now,
        updatedAt: now,
      }
      const snapshot = addPaneToSnapshot(
        sanitizeWorkspaceSnapshot(targetTab.snapshot, state.projects),
        { projectId, paneId, gridId: pane.gridId },
        newContainer(projectId, [paneId], project.layoutMode),
        'compose',
      )
      const groupHasProject =
        targetTab.kind === 'group' && targetTab.sourceId
          ? collectGroupProjectIds(targetTab.sourceId, state.groups).has(projectId)
          : false
      const updated = existing
        ? tabAfterPaneAdded({
            tab: targetTab,
            snapshot,
            projectId,
            paneId,
            groupHasProject,
            projects: state.projects,
            now,
          })
        : { ...targetTab, snapshot }
      const tabs = existing ? replaceTab(workspace.tabs, updated) : workspace.tabs
      return applyTabNavigation({ ...base, workspace: { ...workspace, tabs } }, updated, {
        addTab: !existing,
      })
    })

  const moveFocusedPane = (step: TabStep, paneId?: string): boolean => {
    const state = get()
    const owner = paneId
      ? state.workspace.containers.find((container) => container.paneIds.includes(paneId))
      : undefined
    const ref =
      paneId === undefined
        ? focusedPaneOnScreen(state, useUiStore.getState().activeTerminal)
        : owner
          ? { projectId: owner.projectId, terminalId: paneId }
          : null
    if (!ref) return false
    const targetId = adjacentTabId(state.workspace.tabs, state.workspace.activeTabId, step)
    if (!targetId) return false
    movePane(ref.projectId, ref.terminalId, { tabId: targetId })
    return true
  }

  return {
    openPaneInProjectTab: (projectId, paneId) =>
      navigationUpdate((state) => {
        const found = paneOf(state, projectId, paneId)
        if (!found) return
        const { project, pane } = found
        const gridId = pane.gridId ?? DEFAULT_GRID_ID
        const workspace = {
          ...state.workspace,
          recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
          recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
            kind: 'project',
            id: projectId,
          }),
        }
        const base: ProjectsState = { ...state, workspace }
        const fallback = projectGridContainer(project, gridId)
        const now = Date.now()
        const existing = findProjectTab(workspace.tabs, projectId)
        if (existing) {
          const snapshot = addPaneToSnapshot(
            sanitizeWorkspaceSnapshot(existing.snapshot, state.projects),
            { projectId, paneId, gridId: pane.gridId },
            fallback,
            'replace',
          )
          const tab: WorkspaceTab = { ...existing, snapshot, updatedAt: now }
          const tabs = replaceTab(workspace.tabs, tab)
          return applyTabNavigation({ ...base, workspace: { ...workspace, tabs } }, tab)
        }
        const tab: WorkspaceTab = {
          id: nanoid(),
          kind: 'project',
          sourceId: projectId,
          label: project.name,
          color: project.color,
          iconUrl: project.iconUrl,
          snapshot: makeSnapshot(base, [fallback], projectId, null, paneId, VISUAL_RESET),
          createdAt: now,
          updatedAt: now,
        }
        return applyTabNavigation(base, tab, { addTab: true })
      }),

    movePaneToTab: (projectId, paneId, tabId) => movePane(projectId, paneId, { tabId }),
    movePaneToNewTab: (projectId, paneId) => movePane(projectId, paneId, { newTab: true }),
    moveFocusedPaneToNextTab: (paneId) => moveFocusedPane(1, paneId),
    moveFocusedPaneToPreviousTab: (paneId) => moveFocusedPane(-1, paneId),
  }
}
