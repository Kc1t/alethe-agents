/** Pane-creation actions of the terminals slice: terminals, agents, and the special pane kinds. */
import { nanoid } from 'nanoid'

import { getLocale, translate } from '../lib/i18n'
import {
  getProjectDefaultCwd,
  getProjectRepoRoot,
  makeDefaultTerminal,
  makeDiffPane,
  makeFilePane,
  makeWebPane,
  newContainer,
  rememberProjectTab,
  rememberWorkspaceTab,
} from '../lib/terminals/terminalFactory'
import { isShellAgentType, type Terminal } from '../lib/types'
import { resolvePanePlacement } from '../lib/workspace/paneTabMoves'
import type { ProjectsState } from './projectsStore'
import type { SliceCtx } from './projectsStore.slices'
import { useUiStore } from './uiStore'

function t(key: Parameters<typeof translate>[1], params?: Record<string, string | number>) {
  return translate(getLocale(), key, params)
}

/** Whether a new pane of `projectId` opens in its project's own tab instead of the open one. */
function opensInProjectTab(state: ProjectsState, projectId: string): boolean {
  return (
    resolvePanePlacement({
      containers: state.workspace.containers,
      projectId,
      opensInProjectTab: state.preferences.paneOpensInProjectTab,
    }) === 'projectTab'
  )
}

type TerminalPanesSlice = Pick<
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
>

export function createTerminalPanesSlice({ get, update }: SliceCtx): TerminalPanesSlice {
  return {
    createTerminal: (projectId, args) => {
      let terminal = makeDefaultTerminal(args)
      const inProjectTab = !args.joinOpenTab && opensInProjectTab(get(), projectId)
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
        if (inProjectTab) return { projects }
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
      if (inProjectTab) get().openPaneInProjectTab(projectId, terminal.id)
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
      if (args.gridId) pane.gridId = args.gridId
      update((state) => {
        const projects = state.projects.map((p) =>
          p.id === projectId ? { ...p, terminals: [...p.terminals, pane] } : p,
        )
        if (args.inProjectTab) return { projects }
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
      if (args.inProjectTab) get().openPaneInProjectTab(projectId, pane.id)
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
      const inProjectTab = opensInProjectTab(get(), projectId)
      update((state) => {
        if (!state.projects.some((p) => p.id === projectId)) return
        const projects = state.projects.map((p) =>
          p.id === projectId ? { ...p, terminals: [...p.terminals, pane] } : p,
        )
        if (inProjectTab) return { projects }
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
      if (inProjectTab) get().openPaneInProjectTab(projectId, pane.id)
      return pane
    },
  }
}
