/** Terminal and workspace-container actions extracted from the main store. */
import { nanoid } from 'nanoid'

import { getLocale, translate } from '../lib/i18n'
import { activeProjectGrid, projectGridContainer } from '../lib/layout/projectGrids'
import {
  clearTerminalPtyIds,
  collectTerminalPtyIds,
  getProjectDefaultCwd,
  getProjectRepoRoot,
  makeDefaultTerminal,
  makeDiffPane,
  makeFilePane,
  makeWebPane,
  newContainer,
  rememberProjectTab,
  rememberWorkspaceTab,
  resetTerminalRuntime,
  touchTerminalUsage,
} from '../lib/terminals/terminalFactory'
import { cleanupPtys } from '../lib/terminals/terminalLifecycle'
import { isTerminalUsageFresh } from '../lib/terminals/terminalUsage'
import { isShellAgentType, type Terminal } from '../lib/types'
import { sanitizeWorkspaceSnapshot } from '../lib/workspace/workspaceNavigation'
import type { ProjectsState } from './projectsStore'
import type { SliceCtx } from './projectsStore.slices'
import { useUiStore } from './uiStore'

function t(key: Parameters<typeof translate>[1], params?: Record<string, string | number>) {
  return translate(getLocale(), key, params)
}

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

export function createTerminalsSlice({
  get,
  update,
  updateTerminal,
  navigationUpdate,
}: SliceCtx): TerminalsSlice {
  return {
    createTerminal: (projectId, args) => {
      let terminal = makeDefaultTerminal(args)
      update((state) => {
        const sourceProject = state.projects.find((p) => p.id === projectId)
        const inheritedCwd = getProjectDefaultCwd(sourceProject)
        const finalCwd = args.cwd.trim() || inheritedCwd
        terminal = makeDefaultTerminal({
          ...args,
          cwd: finalCwd,
          firstTab: {
            ...args.firstTab,
            cwd: args.firstTab.cwd.trim() || finalCwd,
          },
        })
        terminal.gridId = args.gridId
        const projects = state.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                ...(!args.worktreeAgentId && finalCwd ? { defaultCwd: finalCwd } : {}),
                terminals: [...p.terminals, terminal],
              }
            : p,
        )
        const project = projects.find((p) => p.id === projectId)
        const layout = project?.layoutMode ?? 'auto'
        const existing = state.workspace.containers.find((c) => c.projectId === projectId)
        const containers = existing
          ? state.workspace.containers.map((c) =>
              c.projectId === projectId
                ? { ...c, paneIds: [...c.paneIds, terminal.id], lastUsedAt: Date.now() }
                : c,
            )
          : [...state.workspace.containers, newContainer(projectId, [terminal.id], layout)]
        return {
          projects,
          workspace: {
            ...state.workspace,
            containers,
            recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
            recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
              kind: 'project',
              id: projectId,
            }),
          },
        }
      })
      return terminal
    },

    createAgentTerminal: async (projectId, args) => {
      const state = get()
      const project = state.projects.find((p) => p.id === projectId)
      args = { ...args, gridId: args.gridId }
      const wantsIsolation = Boolean(project?.autoWorktree) && !isShellAgentType(args.firstTab.type)
      if (project && wantsIsolation) {
        // worktree_provision resolve a raiz de verdade via `--git-common-dir`

        const repo =
          getProjectRepoRoot(project) ||
          getProjectDefaultCwd(project, state.projects) ||
          args.cwd.trim()
        if (repo) {
          const agentId = `${args.firstTab.type.slice(0, 2)}-${nanoid(6)}`.replace(
            /[^A-Za-z0-9_-]/g,
            'x',
          )
          try {
            const { worktreeProvision, gitInit } = await import('../lib/tauri')

            try {
              await gitInit(repo)
            } catch (initErr) {
              console.warn('[projectsStore] auto-gitInit on spawn failed:', initErr)
            }
            const info = await worktreeProvision(
              repo,
              agentId,
              project.worktreeMode ?? 'gitWorktree',
            )
            return get().createTerminal(projectId, {
              name: args.name,
              gridId: args.gridId,
              cwd: info.path,
              firstTab: { ...args.firstTab, cwd: info.path },
              worktreeAgentId: agentId,
            })
          } catch (error) {
            console.warn(
              '[projectsStore] autoWorktree failed; falling back to a plain terminal:',
              error,
            )
            useUiStore.getState().pushToast({
              title: t('term.autoIsolationFailedTitle'),
              body: t('term.autoIsolationFailedBody', { error: String(error).slice(0, 200) }),
            })
          }
        }
      }
      return get().createTerminal(projectId, args)
    },

    createFilePane: (projectId, args) => {
      const pane = makeFilePane(args)
      update((state) => {
        const projects = state.projects.map((p) =>
          p.id === projectId ? { ...p, terminals: [...p.terminals, pane] } : p,
        )
        const project = projects.find((p) => p.id === projectId)
        const layout = project?.layoutMode ?? 'auto'
        const existing = state.workspace.containers.find((c) => c.projectId === projectId)
        const containers = existing
          ? state.workspace.containers.map((c) =>
              c.projectId === projectId
                ? { ...c, paneIds: [...c.paneIds, pane.id], lastUsedAt: Date.now() }
                : c,
            )
          : [...state.workspace.containers, newContainer(projectId, [pane.id], layout)]
        return {
          projects,
          workspace: {
            ...state.workspace,
            containers,
            recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
            recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
              kind: 'project',
              id: projectId,
            }),
          },
        }
      })
      return pane
    },

    createDiffPane: (projectId, args) => {
      const pane = makeDiffPane(args)
      update((state) => {
        const projects = state.projects.map((p) =>
          p.id === projectId ? { ...p, terminals: [...p.terminals, pane] } : p,
        )
        const project = projects.find((p) => p.id === projectId)
        const layout = project?.layoutMode ?? 'auto'
        const existing = state.workspace.containers.find((c) => c.projectId === projectId)
        const containers = existing
          ? state.workspace.containers.map((c) =>
              c.projectId === projectId
                ? { ...c, paneIds: [...c.paneIds, pane.id], lastUsedAt: Date.now() }
                : c,
            )
          : [...state.workspace.containers, newContainer(projectId, [pane.id], layout)]
        return {
          projects,
          workspace: {
            ...state.workspace,
            containers,
            recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
            recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
              kind: 'project',
              id: projectId,
            }),
          },
        }
      })
      return pane
    },

    createWebPane: (projectId, args) => {
      const pane = makeWebPane(args)
      update((state) => {
        const projects = state.projects.map((project) =>
          project.id === projectId
            ? { ...project, terminals: [...project.terminals, pane] }
            : project,
        )
        const project = projects.find((entry) => entry.id === projectId)
        const layout = project?.layoutMode ?? 'auto'
        const existing = state.workspace.containers.find(
          (container) => container.projectId === projectId,
        )
        const containers = existing
          ? state.workspace.containers.map((container) =>
              container.projectId === projectId
                ? {
                    ...container,
                    paneIds: [...container.paneIds, pane.id],
                    lastUsedAt: Date.now(),
                  }
                : container,
            )
          : [...state.workspace.containers, newContainer(projectId, [pane.id], layout)]
        return {
          projects,
          workspace: {
            ...state.workspace,
            containers,
            recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
            recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
              kind: 'project',
              id: projectId,
            }),
          },
        }
      })
      return pane
    },

    createPluginPane: (projectId, pluginId, name) => {
      const pane: Terminal = {
        id: `plugin-${nanoid()}`,
        name,
        cwd: '',
        tabs: [],
        activeTabId: '',
        disabled: false,
        laneVisible: true,
        lastUsedAt: Date.now(),
        kind: 'plugin',
        pluginId,
      }
      update((state) => {
        const projects = state.projects.map((p) =>
          p.id === projectId ? { ...p, terminals: [...p.terminals, pane] } : p,
        )
        const project = projects.find((p) => p.id === projectId)
        const layout = project?.layoutMode ?? 'auto'
        const existing = state.workspace.containers.find((c) => c.projectId === projectId)
        const containers = existing
          ? state.workspace.containers.map((c) =>
              c.projectId === projectId
                ? { ...c, paneIds: [...c.paneIds, pane.id], lastUsedAt: Date.now() }
                : c,
            )
          : [...state.workspace.containers, newContainer(projectId, [pane.id], layout)]
        return {
          projects,
          workspace: {
            ...state.workspace,
            containers,
            recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
            recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
              kind: 'project',
              id: projectId,
            }),
          },
        }
      })
      return pane
    },

    createOrchestratorPane: (projectId, cwd) => {
      const pane: Terminal = {
        id: `orchestrator-${nanoid()}`,
        name: 'Orchestration',
        cwd,
        tabs: [],
        activeTabId: '',
        disabled: false,
        laneVisible: true,
        lastUsedAt: Date.now(),
        kind: 'orchestrator',
      }
      update((state) => {
        const projects = state.projects.map((p) =>
          p.id === projectId ? { ...p, terminals: [...p.terminals, pane] } : p,
        )
        const project = projects.find((p) => p.id === projectId)
        const layout = project?.layoutMode ?? 'auto'
        const existing = state.workspace.containers.find((c) => c.projectId === projectId)
        const containers = existing
          ? state.workspace.containers.map((c) =>
              c.projectId === projectId
                ? { ...c, paneIds: [...c.paneIds, pane.id], lastUsedAt: Date.now() }
                : c,
            )
          : [...state.workspace.containers, newContainer(projectId, [pane.id], layout)]
        return {
          projects,
          workspace: {
            ...state.workspace,
            containers,
            recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
            recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
              kind: 'project',
              id: projectId,
            }),
          },
        }
      })
      return pane
    },

    createWorkerPane: (projectId, jobId, cwd, options) => {
      const existing = get()
        .projects.find((p) => p.id === projectId)
        ?.terminals.find((terminal) => terminal.kind === 'worker' && terminal.workerJobId === jobId)
      if (existing) return existing
      const pane: Terminal = {
        id: `worker-${nanoid()}`,
        name: t('workerPane.name', { id: jobId }),
        cwd,
        tabs: [],
        activeTabId: '',
        disabled: false,
        laneVisible: true,
        lastUsedAt: Date.now(),
        kind: 'worker',
        workerJobId: jobId,
        ...(options?.plannerTerminalId ? { workerPlannerId: options.plannerTerminalId } : {}),
        ...(options?.gridId ? { gridId: options.gridId } : {}),
      }
      update((state) => {
        if (!state.projects.some((p) => p.id === projectId)) return
        const projects = state.projects.map((p) =>
          p.id === projectId ? { ...p, terminals: [...p.terminals, pane] } : p,
        )
        const layout = projects.find((p) => p.id === projectId)?.layoutMode ?? 'auto'
        const container = state.workspace.containers.find((c) => c.projectId === projectId)
        const containers = container
          ? state.workspace.containers.map((c) =>
              c.projectId === projectId
                ? { ...c, paneIds: [...c.paneIds, pane.id], lastUsedAt: Date.now() }
                : c,
            )
          : [...state.workspace.containers, newContainer(projectId, [pane.id], layout)]
        return {
          projects,
          workspace: {
            ...state.workspace,
            containers,
            recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
            recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
              kind: 'project',
              id: projectId,
            }),
          },
        }
      })
      return pane
    },

    createGraphifyPane: (projectId, cwd) => {
      const pane: Terminal = {
        id: `graphify-${nanoid()}`,
        name: translate(getLocale(), 'graphify.paneName'),
        cwd,
        tabs: [],
        activeTabId: '',
        disabled: false,
        laneVisible: true,
        kind: 'graphify',
      }
      update((state) => {
        const projects = state.projects.map((p) =>
          p.id === projectId ? { ...p, terminals: [...p.terminals, pane] } : p,
        )
        const project = projects.find((p) => p.id === projectId)
        const layout = project?.layoutMode ?? 'auto'
        const existing = state.workspace.containers.find((c) => c.projectId === projectId)
        const containers = existing
          ? state.workspace.containers.map((c) =>
              c.projectId === projectId
                ? { ...c, paneIds: [...c.paneIds, pane.id], lastUsedAt: Date.now() }
                : c,
            )
          : [...state.workspace.containers, newContainer(projectId, [pane.id], layout)]
        return {
          projects,
          workspace: {
            ...state.workspace,
            containers,
            recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
            recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
              kind: 'project',
              id: projectId,
            }),
          },
        }
      })
      return pane
    },

    createChatPane: (projectId, args) => {
      const pane: Terminal = {
        id: `chat-${nanoid()}`,
        name: args.name,
        cwd: args.cwd,
        tabs: [],
        activeTabId: '',
        disabled: false,
        laneVisible: true,
        lastUsedAt: Date.now(),
        kind: 'chat',
        chatConversationId: args.conversationId,
        ...(args.gridId ? { gridId: args.gridId } : {}),
      }
      update((state) => {
        if (!state.projects.some((p) => p.id === projectId)) return
        const projects = state.projects.map((p) =>
          p.id === projectId ? { ...p, terminals: [...p.terminals, pane] } : p,
        )
        const layout = projects.find((p) => p.id === projectId)?.layoutMode ?? 'auto'
        const container = state.workspace.containers.find((c) => c.projectId === projectId)
        const containers = container
          ? state.workspace.containers.map((c) =>
              c.projectId === projectId
                ? { ...c, paneIds: [...c.paneIds, pane.id], lastUsedAt: Date.now() }
                : c,
            )
          : [...state.workspace.containers, newContainer(projectId, [pane.id], layout)]
        return {
          projects,
          workspace: {
            ...state.workspace,
            containers,
            recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
            recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
              kind: 'project',
              id: projectId,
            }),
          },
        }
      })
      return pane
    },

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

type ContainersSlice = Pick<
  ProjectsState,
  | 'openPane'
  | 'closePane'
  | 'minimizePane'
  | 'togglePane'
  | 'openContainerWithAllPanes'
  | 'closeContainer'
  | 'closeOtherContainers'
  | 'reorderContainers'
  | 'reorderPaneInContainer'
  | 'groupPanes'
  | 'ungroupPanes'
  | 'setContainerCollapsed'
  | 'setContainerInternalLayout'
  | 'setFullscreenContainer'
  | 'setFullscreenPane'
  | 'setWorkspaceFlat'
>

export function createContainersSlice({ get, update, updateContainer }: SliceCtx): ContainersSlice {
  return {
    openPane: (projectId, terminalId) =>
      update((state) => {
        const project = state.projects.find((p) => p.id === projectId)
        if (!project) return
        const now = Date.now()
        const projects = state.projects.map((p) =>
          p.id !== projectId
            ? p
            : {
                ...p,
                terminals: p.terminals.map((t) =>
                  t.id === terminalId ? touchTerminalUsage(t) : t,
                ),
              },
        )
        const existing = state.workspace.containers.find((c) => c.projectId === projectId)
        if (existing) {
          if (existing.paneIds.includes(terminalId)) {
            return {
              projects,
              workspace: {
                ...state.workspace,
                containers: state.workspace.containers.map((c) =>
                  c.projectId === projectId ? { ...c, lastUsedAt: now } : c,
                ),
                recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
                recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
                  kind: 'project',
                  id: projectId,
                }),
              },
            }
          }
          return {
            projects,
            workspace: {
              ...state.workspace,
              containers: state.workspace.containers.map((c) =>
                c.projectId === projectId
                  ? {
                      ...c,
                      gridId:
                        project.terminals.find((terminal) => terminal.id === terminalId)?.gridId ===
                        c.gridId
                          ? c.gridId
                          : undefined,
                      paneIds: [...c.paneIds, terminalId],
                      lastUsedAt: now,
                    }
                  : c,
              ),
              recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
              recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
                kind: 'project',
                id: projectId,
              }),
            },
          }
        }
        return {
          projects,
          workspace: {
            ...state.workspace,
            containers: [
              ...state.workspace.containers,
              newContainer(projectId, [terminalId], project.layoutMode),
            ],
            recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
            recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
              kind: 'project',
              id: projectId,
            }),
          },
        }
      }),

    closePane: (projectId, terminalId) =>
      update((state) => {
        const project = state.projects.find((p) => p.id === projectId)
        const terminal = project?.terminals.find((t) => t.id === terminalId)
        if (terminal) cleanupPtys(collectTerminalPtyIds([terminal]))
        // A group is drawn through its first member, the only one the container lists, so a
        // grouped pane has to leave its group to disappear. One member left is no group at all,
        // and when the first member closes, the next one takes its place in the container.
        const group = project?.paneGroups?.find((g) => g.paneIds.includes(terminalId))
        const remaining = group?.paneIds.filter((id) => id !== terminalId) ?? []
        const successor = group?.paneIds[0] === terminalId ? remaining[0] : undefined
        const projects = state.projects.map((p) =>
          p.id === projectId
            ? {
                ...p,
                terminals: p.terminals.map((t) =>
                  t.id === terminalId ? clearTerminalPtyIds(t) : t,
                ),
                ...(group && {
                  paneGroups: (p.paneGroups ?? []).flatMap((g) => {
                    if (g !== group) return [g]
                    return remaining.length > 1 ? [{ ...g, paneIds: remaining }] : []
                  }),
                }),
              }
            : p,
        )
        const containers = state.workspace.containers
          .map((c) => {
            if (c.projectId !== projectId) return c
            const ids = c.paneIds.flatMap((id) => {
              if (id !== terminalId) return [id]
              return successor && !c.paneIds.includes(successor) ? [successor] : []
            })
            return { ...c, paneIds: ids }
          })
          .filter((c) => c.paneIds.length > 0 || c.gridId !== undefined)
        return { projects, workspace: { ...state.workspace, containers } }
      }),

    minimizePane: (projectId, terminalId) =>
      update((state) => {
        const project = state.projects.find((p) => p.id === projectId)
        // The PTY is left running; only the pane leaves the visible grid.
        const group = project?.paneGroups?.find((g) => g.paneIds.includes(terminalId))
        const remaining = group?.paneIds.filter((id) => id !== terminalId) ?? []
        const successor = group?.paneIds[0] === terminalId ? remaining[0] : undefined
        const projects = group
          ? state.projects.map((p) =>
              p.id === projectId
                ? {
                    ...p,
                    paneGroups: (p.paneGroups ?? []).flatMap((g) => {
                      if (g !== group) return [g]
                      return remaining.length > 1 ? [{ ...g, paneIds: remaining }] : []
                    }),
                  }
                : p,
            )
          : state.projects
        const containers = state.workspace.containers
          .map((c) => {
            if (c.projectId !== projectId) return c
            const ids = c.paneIds.flatMap((id) => {
              if (id !== terminalId) return [id]
              return successor && !c.paneIds.includes(successor) ? [successor] : []
            })
            return { ...c, paneIds: ids }
          })
          .filter((c) => c.paneIds.length > 0 || c.gridId !== undefined)
        return { projects, workspace: { ...state.workspace, containers } }
      }),

    togglePane: (projectId, terminalId) => {
      const state = get()
      const c = state.workspace.containers.find((x) => x.projectId === projectId)
      if (c?.paneIds.includes(terminalId)) {
        get().closePane(projectId, terminalId)
      } else {
        get().openPane(projectId, terminalId)
      }
    },

    openContainerWithAllPanes: (projectId) =>
      update((state) => {
        const project = state.projects.find((p) => p.id === projectId)
        if (!project || project.terminals.length === 0) return
        const existing = state.workspace.containers.find((c) => c.projectId === projectId)
        // Sai do fullscreen se outro container estava bloqueando a vista
        const fsId = state.preferences.fullscreenContainerId
        const preferences =
          fsId && fsId !== projectId
            ? { ...state.preferences, fullscreenContainerId: null }
            : state.preferences
        if (existing) {
          return {
            preferences,
            workspace: {
              ...state.workspace,
              containers: state.workspace.containers.map((c) =>
                c.projectId === projectId
                  ? {
                      ...c,
                      ...projectGridContainer(project),
                      collapsed: false,
                      lastUsedAt: Date.now(),
                    }
                  : c,
              ),
              recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
              recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
                kind: 'project',
                id: projectId,
              }),
            },
          }
        }
        return {
          preferences,
          workspace: {
            ...state.workspace,
            containers: [...state.workspace.containers, projectGridContainer(project)],
            recentProjectIds: rememberProjectTab(state.workspace.recentProjectIds, projectId),
            recentTabs: rememberWorkspaceTab(state.workspace.recentTabs, {
              kind: 'project',
              id: projectId,
            }),
          },
        }
      }),

    closeContainer: (projectId) =>
      update((state) => {
        const closingPaneIds = new Set(
          state.workspace.containers.find((c) => c.projectId === projectId)?.paneIds ?? [],
        )
        const project = state.projects.find((p) => p.id === projectId)
        const closingTerminals = project?.terminals.filter((t) => closingPaneIds.has(t.id)) ?? []
        cleanupPtys(collectTerminalPtyIds(closingTerminals))
        return {
          projects: state.projects.map((p) =>
            p.id === projectId
              ? {
                  ...p,
                  terminals: p.terminals.map((t) =>
                    closingPaneIds.has(t.id) ? clearTerminalPtyIds(t) : t,
                  ),
                }
              : p,
          ),
          workspace: {
            ...state.workspace,
            containers: state.workspace.containers.filter((c) => c.projectId !== projectId),
          },
        }
      }),

    closeOtherContainers: (keepProjectId) =>
      update((state) => {
        const closingContainers = state.workspace.containers.filter(
          (c) => c.projectId !== keepProjectId,
        )
        const closingByProject = new Map(
          closingContainers.map((c) => [c.projectId, new Set(c.paneIds)]),
        )
        const closingTerminals = state.projects.flatMap((project) => {
          const paneIds = closingByProject.get(project.id)
          if (!paneIds) return []
          return project.terminals.filter((terminal) => paneIds.has(terminal.id))
        })
        cleanupPtys(collectTerminalPtyIds(closingTerminals))
        return {
          projects: state.projects.map((project) => {
            const paneIds = closingByProject.get(project.id)
            if (!paneIds) return project
            return {
              ...project,
              terminals: project.terminals.map((terminal) =>
                paneIds.has(terminal.id) ? clearTerminalPtyIds(terminal) : terminal,
              ),
            }
          }),
          workspace: {
            ...state.workspace,
            containers: state.workspace.containers.filter((c) => c.projectId === keepProjectId),
          },
        }
      }),

    reorderContainers: (fromIndex, toIndex) =>
      update((state) => {
        const next = [...state.workspace.containers]
        const [moved] = next.splice(fromIndex, 1)
        next.splice(toIndex, 0, moved)
        return { workspace: { ...state.workspace, containers: next } }
      }),

    reorderPaneInContainer: (projectId, fromIndex, toIndex) =>
      updateContainer(projectId, (c) => {
        const next = [...c.paneIds]
        const [moved] = next.splice(fromIndex, 1)
        next.splice(toIndex, 0, moved)
        return { ...c, paneIds: next }
      }),

    groupPanes: (projectId, paneIds, options) =>
      update((state) => {
        const project = state.projects.find((p) => p.id === projectId)
        const validIds = [...new Set(paneIds)].filter((id) =>
          project?.terminals.some((t) => t.id === id),
        )
        if (!project || validIds.length < 2) return
        const selected = new Set(validIds)
        const groups = project.paneGroups ?? []
        const absorbed = groups.filter((group) => group.paneIds.some((id) => selected.has(id)))
        const expandedIds = [
          ...new Set(absorbed.flatMap((group) => group.paneIds).concat(validIds)),
        ]
        const remaining = groups.filter((group) => !absorbed.includes(group))
        const kind = options?.kind ?? absorbed.find((group) => group.kind)?.kind
        const plannerId = options?.plannerId ?? absorbed.find((group) => group.plannerId)?.plannerId
        remaining.push({
          id: `pane-group-${Date.now()}`,
          paneIds: expandedIds,
          ...(kind ? { kind } : {}),
          ...(plannerId ? { plannerId } : {}),
        })
        return {
          projects: state.projects.map((p) =>
            p.id === projectId
              ? {
                  ...p,
                  paneGroups: remaining,
                  terminals: p.terminals.map((terminal) =>
                    expandedIds.includes(terminal.id)
                      ? {
                          ...terminal,
                          gridId: p.terminals.find((item) => item.id === validIds[0])?.gridId,
                        }
                      : terminal,
                  ),
                }
              : p,
          ),
        }
      }),

    ungroupPanes: (projectId, groupId) =>
      update((state) => ({
        projects: state.projects.map((p) =>
          p.id === projectId
            ? { ...p, paneGroups: (p.paneGroups ?? []).filter((group) => group.id !== groupId) }
            : p,
        ),
      })),

    setContainerCollapsed: (projectId, collapsed) =>
      updateContainer(projectId, (c) => ({ ...c, collapsed })),

    setContainerInternalLayout: (projectId, layout) => {
      if (
        get().workspace.containers.find((container) => container.projectId === projectId)?.gridId
      ) {
        get().setLayoutMode(projectId, layout)
      } else {
        updateContainer(projectId, (c) => ({ ...c, internalLayout: layout }))
      }
    },

    setFullscreenContainer: (projectId) =>
      update((state) => ({
        preferences: {
          ...state.preferences,
          fullscreenContainerId: projectId,
          isolatedPaneId: null,
        },
      })),

    setFullscreenPane: (terminalId) =>
      update((state) => {
        if (!terminalId) {
          return {
            preferences: {
              ...state.preferences,
              fullscreenContainerId: null,
              isolatedPaneId: null,
            },
          }
        }
        const owner = state.projects.find((p) => p.terminals.some((term) => term.id === terminalId))
        if (!owner) return
        return {
          preferences: {
            ...state.preferences,
            fullscreenContainerId: owner.id,
            isolatedPaneId: terminalId,
          },
        }
      }),

    setWorkspaceFlat: (flat) =>
      update((state) => ({
        preferences: { ...state.preferences, workspaceFlat: flat },
      })),
  }
}
