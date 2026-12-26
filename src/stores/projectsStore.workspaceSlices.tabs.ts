/** Workspace-tab activation, pinning, reordering, renaming, closing and history navigation actions. */
import type { WorkspaceTab } from '../lib/types'
import {
  cloneWorkspaceSnapshot,
  MAX_WORKSPACE_TABS,
  sanitizeWorkspaceSnapshot,
} from '../lib/workspace/workspaceNavigation'
import { moveWorkspaceTab as reorderWorkspaceTabs } from '../lib/workspace/workspaceTabOrder'
import type { ProjectsState } from './projectsStore'
import type { WorkspaceSliceCtx } from './projectsStore.workspaceSlices'

type WorkspaceTabsSlice = Pick<
  ProjectsState,
  | 'activateWorkspaceTab'
  | 'toggleWorkspaceTabPinned'
  | 'moveWorkspaceTab'
  | 'renameWorkspaceTab'
  | 'closeSavedWorkspaceTab'
  | 'reopenClosedWorkspaceTab'
  | 'navigateWorkspaceHistory'
>

export function createWorkspaceTabsSlice({
  navigationUpdate,
  applyTabNavigation,
}: WorkspaceSliceCtx): WorkspaceTabsSlice {
  return {
    activateWorkspaceTab: (tabId) =>
      navigationUpdate((state) => {
        const tab = state.workspace.tabs.find((item) => item.id === tabId)
        return tab ? applyTabNavigation(state, tab) : undefined
      }),

    toggleWorkspaceTabPinned: (tabId) =>
      navigationUpdate((state) => {
        if (!state.workspace.tabs.some((tab) => tab.id === tabId)) return
        const tabs = state.workspace.tabs.map((tab) =>
          tab.id === tabId ? { ...tab, pinned: !tab.pinned, updatedAt: Date.now() } : tab,
        )

        const ordered = [...tabs.filter((tab) => tab.pinned), ...tabs.filter((tab) => !tab.pinned)]
        return { workspace: { ...state.workspace, tabs: ordered } }
      }),

    moveWorkspaceTab: (tabId, toIndex) =>
      navigationUpdate((state) => {
        const tabs = reorderWorkspaceTabs(state.workspace.tabs, tabId, toIndex)
        if (tabs === state.workspace.tabs) return
        return { workspace: { ...state.workspace, tabs } }
      }),

    renameWorkspaceTab: (tabId, name) =>
      navigationUpdate((state) => {
        const tab = state.workspace.tabs.find((item) => item.id === tabId)
        if (!tab) return
        const customLabel = name.trim() || undefined
        if (customLabel === tab.customLabel) return
        const renamed: WorkspaceTab = { ...tab, updatedAt: Date.now() }
        if (customLabel) renamed.customLabel = customLabel
        else delete renamed.customLabel
        const tabs = state.workspace.tabs.map((item) => (item.id === tabId ? renamed : item))
        return { workspace: { ...state.workspace, tabs } }
      }),

    closeSavedWorkspaceTab: (tabId) =>
      navigationUpdate((state) => {
        const index = state.workspace.tabs.findIndex((tab) => tab.id === tabId)
        if (index === -1) return
        const closedTabs = [
          state.workspace.tabs[index],
          ...(state.workspace.closedTabs ?? []).filter((tab) => tab.id !== tabId),
        ].slice(0, MAX_WORKSPACE_TABS)
        const tabs = state.workspace.tabs.filter((tab) => tab.id !== tabId)
        const history = state.workspace.history.filter((entry) => entry.tabId !== tabId)
        if (state.workspace.activeTabId !== tabId) {
          return {
            workspace: {
              ...state.workspace,
              tabs,
              closedTabs,
              history,
              historyIndex: Math.min(state.workspace.historyIndex, history.length - 1),
            },
          }
        }
        const nextTab = tabs[Math.min(index, tabs.length - 1)]
        if (!nextTab) {
          return {
            activeProjectId: null,
            workspace: {
              ...state.workspace,
              containers: [],
              tabs: [],
              closedTabs,
              activeTabId: null,
              activeGroupId: null,
              focusedTerminalId: null,
              history: [],
              historyIndex: -1,
            },
          }
        }
        const base = {
          ...state,
          workspace: {
            ...state.workspace,
            tabs,
            closedTabs,
            history,
            historyIndex: history.length - 1,
          },
        }
        return applyTabNavigation(base, nextTab)
      }),

    reopenClosedWorkspaceTab: () =>
      navigationUpdate((state) => {
        const closedTabs = state.workspace.closedTabs ?? []
        const tab = closedTabs[0]
        if (!tab) return
        const restored = sanitizeWorkspaceSnapshot(tab.snapshot, state.projects)
        const nextTab = { ...tab, snapshot: restored, updatedAt: Date.now() }
        const base = {
          ...state,
          workspace: {
            ...state.workspace,
            closedTabs: closedTabs.slice(1),
          },
        }
        return applyTabNavigation(base, nextTab, { addTab: true })
      }),

    navigateWorkspaceHistory: (direction) =>
      navigationUpdate((state) => {
        const targetIndex = state.workspace.historyIndex + direction
        if (targetIndex < 0 || targetIndex >= state.workspace.history.length) return
        const target = state.workspace.history[targetIndex]
        const tab = state.workspace.tabs.find((item) => item.id === target.tabId)
        if (!tab) return
        const snapshot = sanitizeWorkspaceSnapshot(target.snapshot, state.projects)
        return {
          activeProjectId: snapshot.activeProjectId,
          preferences: {
            ...state.preferences,
            workspaceFlat: snapshot.workspaceFlat,
            fullscreenContainerId: snapshot.fullscreenContainerId,
            workspaceGridLayout: snapshot.workspaceGridLayout,
          },
          workspace: {
            ...state.workspace,
            containers: cloneWorkspaceSnapshot(snapshot).containers,
            activeTabId: tab.id,
            activeGroupId: snapshot.activeGroupId,
            focusedTerminalId: snapshot.focusedTerminalId,
            historyIndex: targetIndex,
            tabs: state.workspace.tabs.map((item) =>
              item.id === tab.id ? { ...item, snapshot } : item,
            ),
          },
        }
      }),
  }
}
