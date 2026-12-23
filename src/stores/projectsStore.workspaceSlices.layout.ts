/** Layout-mode and grid-layout actions of the workspace slice. */
import { nanoid } from 'nanoid'

import type { GridLayout, GridLayoutHistoryEntry } from '../lib/types'
import {
  captureWorkspaceSnapshot,
  replaceCurrentHistorySnapshot,
} from '../lib/workspace/workspaceNavigation'
import type { ProjectsState } from './projectsStore'
import type { WorkspaceSliceCtx } from './projectsStore.workspaceSlices'

const MAX_GRID_LAYOUT_HISTORY = 8

function layoutsMatch(left: GridLayout, right: GridLayout): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function rememberGridLayout(
  history: GridLayoutHistoryEntry[] | undefined,
  layout: GridLayout,
): GridLayoutHistoryEntry[] {
  const current = history ?? []
  if (current[0] && layoutsMatch(current[0].layout, layout)) return current
  return [{ id: nanoid(), savedAt: Date.now(), layout: structuredClone(layout) }, ...current].slice(
    0,
    MAX_GRID_LAYOUT_HISTORY,
  )
}

type WorkspaceLayoutSlice = Pick<
  ProjectsState,
  | 'toggleProjectCollapsed'
  | 'setLayoutMode'
  | 'setProjectGridLayout'
  | 'setGroupLayoutMode'
  | 'setGroupGridLayout'
  | 'setWorkspaceGridLayout'
>

export function createWorkspaceLayoutSlice({
  update,
  updateProject,
  updateContainer,
}: WorkspaceSliceCtx): WorkspaceLayoutSlice {
  return {
    toggleProjectCollapsed: (id) => updateProject(id, (p) => ({ ...p, collapsed: !p.collapsed })),

    setLayoutMode: (projectId, layout) => {
      updateProject(projectId, (p) => ({ ...p, layoutMode: layout }))
      updateContainer(projectId, (c) => ({ ...c, internalLayout: layout }))
    },

    setProjectGridLayout: (projectId, layout, recordHistory = false) =>
      update((state) => ({
        projects: state.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                gridLayout: layout,
                layoutMode: 'grid',
                gridLayoutHistory: recordHistory
                  ? rememberGridLayout(p.gridLayoutHistory, layout)
                  : p.gridLayoutHistory,
              }
            : p,
        ),
        // Keep the open workspace container in sync so the new grid applies immediately.
        workspace: {
          ...state.workspace,
          containers: state.workspace.containers.map((c) =>
            c.projectId === projectId ? { ...c, internalLayout: 'grid' } : c,
          ),
        },
      })),

    setGroupLayoutMode: (groupId, mode) =>
      update((state) => ({
        groups: state.groups.map((g) => (g.id === groupId ? { ...g, layoutMode: mode } : g)),
      })),

    setGroupGridLayout: (groupId, layout, recordHistory = false) =>
      update((state) => ({
        groups: state.groups.map((g) =>
          g.id === groupId
            ? {
                ...g,
                gridLayout: layout,
                layoutMode: 'grid',
                gridLayoutHistory: recordHistory
                  ? rememberGridLayout(g.gridLayoutHistory, layout)
                  : g.gridLayoutHistory,
              }
            : g,
        ),
      })),

    setWorkspaceGridLayout: (layout, recordHistory = false) =>
      update((state) => {
        const workspaceGridLayout = layout ?? undefined
        const preferences = {
          ...state.preferences,
          workspaceFlat: false,
          workspaceGridLayout,
          workspaceGridLayoutHistory:
            layout && recordHistory
              ? rememberGridLayout(state.preferences.workspaceGridLayoutHistory, layout)
              : state.preferences.workspaceGridLayoutHistory,
        }
        const activeTab = state.workspace.tabs.find((tab) => tab.id === state.workspace.activeTabId)
        if (!activeTab) return { preferences }

        const snapshot = captureWorkspaceSnapshot({
          containers: state.workspace.containers,
          activeProjectId: state.activeProjectId,
          activeGroupId: state.workspace.activeGroupId,
          focusedTerminalId: state.workspace.focusedTerminalId,
          preferences,
        })
        const updatedTab = { ...activeTab, snapshot, updatedAt: Date.now() }
        return {
          preferences,
          workspace: {
            ...state.workspace,
            tabs: state.workspace.tabs.map((tab) => (tab.id === updatedTab.id ? updatedTab : tab)),
            history: replaceCurrentHistorySnapshot(
              state.workspace.history,
              state.workspace.historyIndex,
              updatedTab,
            ),
          },
        }
      }),
  }
}
