/** Terminal and workspace-container actions extracted from the main store. */
import { activeProjectGrid } from '../lib/layout/projectGrids'
import {
  clearTerminalPtyIds,
  collectTerminalPtyIds,
  getProjectRepoRoot,
  resetTerminalRuntime,
  touchTerminalUsage,
} from '../lib/terminals/terminalFactory'
import { cleanupPtys } from '../lib/terminals/terminalLifecycle'
import { isTerminalUsageFresh } from '../lib/terminals/terminalUsage'
import { sanitizeWorkspaceSnapshot } from '../lib/workspace/workspaceNavigation'
import type { ProjectsState } from './projectsStore'
import type { SliceCtx } from './projectsStore.slices'
import { createTerminalPanesSlice } from './projectsStore.terminalSlices.panes'

export { createContainersSlice } from './projectsStore.terminalSlices.containers'

type TerminalsSlice = Pick<
  ProjectsState,
  | 'createTerminal'
  | 'createAgentTerminal'
  | 'createFilePane'
  | 'createDiffPane'
  | 'createWebPane'
  | 'createGraphifyPane'
  | 'createOrchestratorPane'
  | 'createWorkerPane'
  | 'createPluginPane'
  | 'createChatPane'
  | 'setChatPaneConversation'
  | 'renameTerminal'
  | 'setBrowserEngine'
  | 'markGsdSyncViewer'
  | 'deleteTerminal'
  | 'deleteTerminalWithWorktreeCleanup'
  | 'killTerminal'
  | 'moveTerminal'
  | 'setTerminalDisabled'
  | 'setProjectDisabled'
  | 'setLaneVisible'
  | 'setTerminalTopbarPinned'
  | 'setTerminalRemoteShared'
  | 'markTerminalUsed'
>

export function createTerminalsSlice(ctx: SliceCtx): TerminalsSlice {
  const { get, update, updateTerminal, navigationUpdate } = ctx
  return {
    ...createTerminalPanesSlice(ctx),

    setChatPaneConversation: (projectId, terminalId, conversationId) =>
      updateTerminal(projectId, terminalId, (t) =>
        t.chatConversationId === conversationId ? t : { ...t, chatConversationId: conversationId },
      ),

    renameTerminal: (projectId, terminalId, name) => {
      // `customName` lets the sidebar rows prefer this over their own live auto-title (Claude's
      // session title, or the active sub-tab's agent-type name) — see the Terminal type.
      updateTerminal(projectId, terminalId, (t) => ({ ...t, name, customName: true }))
      // The topbar's saved/pinned tab strip snapshots its label at creation time and never
      // rereads the terminal, so a rename has to be pushed into it explicitly here. Uses
      // `navigationUpdate` so this targeted relabel isn't immediately overwritten by the active-tab
      // composition resync that a plain `update` touching `workspace` would trigger.
      navigationUpdate((state) => ({
        workspace: {
          ...state.workspace,
          tabs: state.workspace.tabs.map((tab) =>
            tab.kind === 'terminal' &&
            tab.sourceId === terminalId &&
            tab.sourceProjectId === projectId
              ? { ...tab, label: name }
              : tab,
          ),
        },
      }))
    },

    setBrowserEngine: (projectId, terminalId, engine) =>
      updateTerminal(projectId, terminalId, (t) => ({
        ...t,
        browserConfig: { ...t.browserConfig, engine },
      })),

    markGsdSyncViewer: (projectId, terminalId) =>
      updateTerminal(projectId, terminalId, (t) =>
        t.gsdSyncViewer ? t : { ...t, gsdSyncViewer: true },
      ),

    deleteTerminal: (projectId, terminalId) =>
      update((state) => {
        const project = state.projects.find((p) => p.id === projectId)
        const terminal = project?.terminals.find((t) => t.id === terminalId)

        // teardown da worktree inteira — arrasta junto o terminal "viewer" GSD

        const idsToRemove = new Set([terminalId])
        if (terminal?.worktreeAgentId && terminal.cwd) {
          for (const sibling of project?.terminals ?? []) {
            if (sibling.gsdSyncViewer && sibling.cwd === terminal.cwd) idsToRemove.add(sibling.id)
          }
        }
        const terminalsToClean = (project?.terminals ?? []).filter((t) => idsToRemove.has(t.id))
        if (terminalsToClean.length > 0) cleanupPtys(collectTerminalPtyIds(terminalsToClean))
        const projects = state.projects.map((p) => {
          if (p.id !== projectId) return p
          const paneGroups = (p.paneGroups ?? [])
            .map((group) => ({
              ...group,
              paneIds: group.paneIds.filter((id) => !idsToRemove.has(id)),
            }))
            .filter((group) => group.paneIds.length > 1)
          return {
            ...p,
            terminals: p.terminals.filter((t) => !idsToRemove.has(t.id)),
            paneGroups: paneGroups.length > 0 ? paneGroups : undefined,
          }
        })
        // remove pane do container; se container ficou vazio, remove container
        const containers = state.workspace.containers
          .map((c) => {
            if (c.projectId !== projectId) return c
            return { ...c, paneIds: c.paneIds.filter((id) => !idsToRemove.has(id)) }
          })
          .filter((c) => c.paneIds.length > 0 || c.gridId !== undefined)
        const tabs = state.workspace.tabs
          .filter(
            (tab) =>
              !(
                tab.kind === 'terminal' &&
                tab.sourceProjectId === projectId &&
                idsToRemove.has(tab.sourceId ?? '')
              ),
          )
          .map((tab) => ({
            ...tab,
            snapshot: sanitizeWorkspaceSnapshot(tab.snapshot, projects),
          }))
        const tabIds = new Set(tabs.map((tab) => tab.id))
        const history = state.workspace.history
          .filter((entry) => tabIds.has(entry.tabId))
          .map((entry) => ({
            ...entry,
            snapshot: sanitizeWorkspaceSnapshot(entry.snapshot, projects),
          }))
        return {
          projects,
          workspace: {
            ...state.workspace,
            containers,
            tabs,
            activeTabId: tabIds.has(state.workspace.activeTabId ?? '')
              ? state.workspace.activeTabId
              : (tabs[0]?.id ?? null),
            focusedTerminalId: idsToRemove.has(state.workspace.focusedTerminalId ?? '')
              ? null
              : state.workspace.focusedTerminalId,
            history,
            historyIndex: Math.min(state.workspace.historyIndex, history.length - 1),
          },
        }
      }),

    deleteTerminalWithWorktreeCleanup: async (projectId, terminalId) => {
      const project = get().projects.find((p) => p.id === projectId)
      const terminal = project?.terminals.find((t) => t.id === terminalId)
      if (!terminal?.worktreeAgentId) {
        get().deleteTerminal(projectId, terminalId)
        return
      }
      const { killPtyTree, worktreeRemove } = await import('../lib/tauri')
      const ptyIds = collectTerminalPtyIds([terminal])

      await Promise.all(ptyIds.map((id) => killPtyTree(id).catch(() => [])))
      const repo = getProjectRepoRoot(project)
      if (repo) {
        try {
          await worktreeRemove(repo, terminal.worktreeAgentId, true)
        } catch (firstErr) {
          if (String(firstErr).includes('worktree_not_found')) {
            // The worktree was already removed.
          } else {
            await new Promise((resolve) => setTimeout(resolve, 400))
            try {
              await worktreeRemove(repo, terminal.worktreeAgentId, true)
            } catch (secondErr) {
              if (!String(secondErr).includes('worktree_not_found')) {
                get().addOrphanWorktree(projectId, {
                  path: terminal.cwd ?? '',
                  mode: 'gitWorktree',
                })
              }
              console.warn(
                '[projectsStore] could not remove the worktree while deleting the terminal:',
                secondErr,
              )
            }
          }
        }
      }
      get().deleteTerminal(projectId, terminalId)
    },

    killTerminal: (projectId, terminalId) =>
      update((state) => {
        const terminal = state.projects
          .find((p) => p.id === projectId)
          ?.terminals.find((t) => t.id === terminalId)
        if (terminal) cleanupPtys(collectTerminalPtyIds([terminal]))

        const projects = state.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                terminals: p.terminals.map((t) =>
                  t.id === terminalId ? resetTerminalRuntime(t) : t,
                ),
              }
            : p,
        )
        const containers = state.workspace.containers
          .map((c) =>
            c.projectId === projectId
              ? { ...c, paneIds: c.paneIds.filter((id) => id !== terminalId) }
              : c,
          )
          .filter((c) => c.paneIds.length > 0 || c.gridId !== undefined)
        return {
          projects,
          workspace: {
            ...state.workspace,
            containers,
            focusedTerminalId:
              state.workspace.focusedTerminalId === terminalId
                ? null
                : state.workspace.focusedTerminalId,
          },
        }
      }),

    moveTerminal: (fromProjectId, terminalId, toProjectId) => {
      if (fromProjectId === toProjectId) return
      update((state) => {
        const from = state.projects.find((p) => p.id === fromProjectId)
        if (!from) return
        const terminal = from.terminals.find((t) => t.id === terminalId)
        if (!terminal) return
        const projects = state.projects.map((p) => {
          if (p.id === fromProjectId) {
            return { ...p, terminals: p.terminals.filter((t) => t.id !== terminalId) }
          }
          if (p.id === toProjectId) {
            return {
              ...p,
              terminals: [...p.terminals, { ...terminal, gridId: activeProjectGrid(p).id }],
            }
          }
          return p
        })
        const containers = state.workspace.containers
          .map((c) =>
            c.projectId === fromProjectId
              ? { ...c, paneIds: c.paneIds.filter((id) => id !== terminalId) }
              : c,
          )
          .filter((c) => c.paneIds.length > 0 || c.gridId !== undefined)
        return { projects, workspace: { ...state.workspace, containers } }
      })
    },

    setTerminalDisabled: (projectId, terminalId, disabled) =>
      updateTerminal(projectId, terminalId, (t) => {
        if (disabled) {
          cleanupPtys(collectTerminalPtyIds([t]))
          return { ...clearTerminalPtyIds(t), disabled }
        }
        return { ...t, disabled }
      }),

    setProjectDisabled: (projectId, disabled) =>
      update((state) => {
        const projects = state.projects.map((p) => {
          if (p.id !== projectId) return p
          if (disabled) cleanupPtys(collectTerminalPtyIds(p.terminals))
          return {
            ...p,
            terminals: p.terminals.map((t) => ({
              ...(disabled ? clearTerminalPtyIds(t) : t),
              disabled,
            })),
          }
        })
        if (disabled) {
          const containers = state.workspace.containers.filter((c) => c.projectId !== projectId)
          return { projects, workspace: { ...state.workspace, containers } }
        }
        return { projects }
      }),

    setLaneVisible: (projectId, terminalId, visible) =>
      updateTerminal(projectId, terminalId, (t) => ({ ...t, laneVisible: visible })),

    setTerminalTopbarPinned: (projectId, terminalId, pinned) =>
      updateTerminal(projectId, terminalId, (t) => ({ ...t, topbarPinned: pinned })),

    setTerminalRemoteShared: (projectId, terminalId, shared) =>
      updateTerminal(projectId, terminalId, (t) => ({ ...t, remoteShared: shared })),

    markTerminalUsed: (projectId, terminalId) => {
      if (isTerminalUsageFresh(get().projects, terminalId, Date.now())) return
      updateTerminal(projectId, terminalId, (t) => touchTerminalUsage(t))
    },

    /* ------------ workspace containers ------------ */
  }
}
