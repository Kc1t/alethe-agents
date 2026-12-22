/** Group and project actions extracted from the main store. */
import { nanoid } from 'nanoid'

import { normalizeProjectGrids } from '../lib/layout/projectGrids'
import { collectTerminalPtyIds } from '../lib/terminals/terminalFactory'
import { cleanupPtys } from '../lib/terminals/terminalLifecycle'
import type { Project } from '../lib/types'
import { sanitizeWorkspaceSnapshot } from '../lib/workspace/workspaceNavigation'
import type { ProjectsState } from './projectsStore'
import { createProjectWorktreesSlice } from './projectsStore.projectSlices.worktrees'
import type { SliceCtx } from './projectsStore.slices'

export { createGroupsSlice } from './projectsStore.projectSlices.groups'

type ProjectsSlice = Pick<
  ProjectsState,
  | 'createProject'
  | 'importProjectFromFile'
  | 'renameProject'
  | 'archiveProject'
  | 'unarchiveProject'
  | 'setProjectHidden'
  | 'setProjectColor'
  | 'setProjectIconUrl'
  | 'addMarkdownComment'
  | 'removeMarkdownComment'
  | 'setWorktreeMode'
  | 'setValidationCommands'
  | 'setHealthCheckCommand'
  | 'setHealthCheckPath'
  | 'setGsdWatcherEnabled'
  | 'setConflictAgentProvider'
  | 'setConflictAgentModel'
  | 'setReviewAgentProvider'
  | 'setReviewAgentModel'
  | 'setGraphifyEnabled'
  | 'setAutoWorktree'
  | 'setMergePostAction'
  | 'relocateMergeAgentTerminal'
  | 'migrateProjectTerminalsToWorktrees'
  | 'addOrphanWorktree'
  | 'removeOrphanWorktree'
  | 'setCleaningOrphans'
  | 'cleanupOrphanWorktrees'
  | 'deleteProject'
  | 'applyProjectMergePlan'
  | 'setProjectGithubUrl'
  | 'setProjectLocalOverrides'
  | 'setProjectToolingManifest'
  | 'relocateProject'
  | 'describeProject'
>

export function createProjectsSlice(ctx: SliceCtx): ProjectsSlice {
  const { update, updateProject, navigationUpdate } = ctx
  return {
    ...createProjectWorktreesSlice(ctx),

    createProject: ({
      name,
      mode = 'standard',
      color,
      iconUrl,
      groupId = null,
      defaultCwd,
      githubUrl,
      firstBootPending,
    }) => {
      const project: Project = normalizeProjectGrids({
        id: nanoid(),
        name,
        mode,
        color,
        iconUrl,
        groupId,
        ...(defaultCwd?.trim() ? { defaultCwd: defaultCwd.trim() } : {}),
        githubUrl,
        firstBootPending,
        terminals: [],
        layoutMode: 'auto',
        collapsed: false,
        createdAt: Date.now(),
      })
      update((state) => {
        const groups =
          groupId === null
            ? state.groups
            : state.groups.map((g) =>
                g.id === groupId ? { ...g, projectIds: [...g.projectIds, project.id] } : g,
              )
        const ungroupedOrder =
          groupId === null ? [...state.ungroupedOrder, project.id] : state.ungroupedOrder
        return {
          projects: [...state.projects, project],
          groups,
          ungroupedOrder,
          activeProjectId: state.activeProjectId ?? project.id,
        }
      })
      return project
    },

    describeProject: (id, gridId, text) =>
      updateProject(id, (project) => {
        const description = text.trim()
        const described = {
          description: description || undefined,
          describedAt: description ? Date.now() : undefined,
        }
        if (gridId === null) return { ...project, ...described }
        return {
          ...project,
          grids: project.grids?.map((grid) =>
            grid.id === gridId ? { ...grid, ...described } : grid,
          ),
        }
      }),

    importProjectFromFile: (data, groupId = null) => {
      const project: Project = normalizeProjectGrids({
        ...data,
        id: nanoid(),
        groupId,
        archived: false,
        createdAt: Date.now(),
        // No live process ever exists to reuse for a freshly imported
        // project — zeroes every tab's ptyId, but keeps sessionId (tries to
        // resume on purpose on the next spawn, same logic as the worktree
        // migration item).
        terminals: (data.terminals ?? []).map((terminal) => ({
          ...terminal,
          tabs: terminal.tabs.map((tab) => ({ ...tab, ptyId: null })),
        })),
      })
      update((state) => {
        const groups =
          groupId === null
            ? state.groups
            : state.groups.map((g) =>
                g.id === groupId ? { ...g, projectIds: [...g.projectIds, project.id] } : g,
              )
        const ungroupedOrder =
          groupId === null ? [...state.ungroupedOrder, project.id] : state.ungroupedOrder
        return { projects: [...state.projects, project], groups, ungroupedOrder }
      })
      return project
    },

    applyProjectMergePlan: (plan) => {
      if (plan.updates.length === 0 && plan.creates.length === 0) return
      const patches = new Map(plan.updates.map((u) => [u.id, u.patch]))
      update((state) => ({
        projects: [
          ...state.projects.map((p) => {
            const patch = patches.get(p.id)
            return patch ? normalizeProjectGrids({ ...p, ...patch }, p) : p
          }),
          ...plan.creates,
        ],
        ungroupedOrder: [...state.ungroupedOrder, ...plan.creates.map((p) => p.id)],
      }))
    },

    setProjectGithubUrl: (id, githubUrl) => updateProject(id, (p) => ({ ...p, githubUrl })),

    setProjectLocalOverrides: (id, groups) =>
      updateProject(id, (p) => ({ ...p, localOverrides: groups.length ? groups : undefined })),

    setProjectToolingManifest: (id, toolingManifest) =>
      updateProject(id, (p) => ({ ...p, toolingManifest })),

    relocateProject: (id, path) =>
      updateProject(id, (p) => ({ ...p, defaultCwd: path, pendingRelocation: undefined })),

    renameProject: (id, name) => {
      updateProject(id, (p) => ({ ...p, name }))
      // The topbar's saved/pinned tab strip snapshots its label at creation time and never
      // rereads the project, so a rename has to be pushed into it explicitly here. Uses
      // `navigationUpdate` so this targeted relabel isn't immediately overwritten by the active-tab
      // composition resync that a plain `update` touching `workspace` would trigger.
      navigationUpdate((state) => ({
        workspace: {
          ...state.workspace,
          tabs: state.workspace.tabs.map((tab) =>
            tab.kind === 'project' && tab.sourceId === id ? { ...tab, label: name } : tab,
          ),
        },
      }))
    },

    archiveProject: (id) => updateProject(id, (p) => ({ ...p, archived: true })),

    unarchiveProject: (id) => updateProject(id, (p) => ({ ...p, archived: false })),

    setProjectHidden: (id, hidden) => updateProject(id, (p) => ({ ...p, hidden })),

    setProjectColor: (id, color) => updateProject(id, (p) => ({ ...p, color })),

    setProjectIconUrl: (id, iconUrl) => updateProject(id, (p) => ({ ...p, iconUrl })),

    addMarkdownComment: (projectId, comment) =>
      updateProject(projectId, (p) => ({
        ...p,
        markdownComments: [
          ...(p.markdownComments ?? []),
          { ...comment, id: nanoid(), createdAt: Date.now() },
        ],
      })),

    removeMarkdownComment: (projectId, commentId) =>
      updateProject(projectId, (p) => ({
        ...p,
        markdownComments: (p.markdownComments ?? []).filter((comment) => comment.id !== commentId),
      })),

    setWorktreeMode: (id, worktreeMode) => updateProject(id, (p) => ({ ...p, worktreeMode })),

    setValidationCommands: (id, validationCommands) =>
      updateProject(id, (p) => ({ ...p, validationCommands })),

    setHealthCheckCommand: (id, healthCheckCommand) =>
      updateProject(id, (p) => ({ ...p, healthCheckCommand })),

    setHealthCheckPath: (id, healthCheckPath) =>
      updateProject(id, (p) => ({ ...p, healthCheckPath })),

    setGsdWatcherEnabled: (id, gsdWatcherEnabled) =>
      updateProject(id, (p) => ({ ...p, gsdWatcherEnabled })),

    setConflictAgentProvider: (id, conflictAgentProvider) =>
      updateProject(id, (p) => ({ ...p, conflictAgentProvider })),

    setConflictAgentModel: (id, conflictAgentModel) =>
      updateProject(id, (p) => ({ ...p, conflictAgentModel })),

    setReviewAgentProvider: (id, reviewAgentProvider) =>
      updateProject(id, (p) => ({ ...p, reviewAgentProvider })),

    setReviewAgentModel: (id, reviewAgentModel) =>
      updateProject(id, (p) => ({ ...p, reviewAgentModel })),

    setGraphifyEnabled: (id, graphifyEnabled) =>
      updateProject(id, (p) => ({ ...p, graphifyEnabled })),

    setAutoWorktree: (id, autoWorktree) => updateProject(id, (p) => ({ ...p, autoWorktree })),

    setMergePostAction: (id, mergePostAction) =>
      updateProject(id, (p) => ({ ...p, mergePostAction })),

    deleteProject: (id) =>
      update((state) => {
        const project = state.projects.find((p) => p.id === id)
        if (!project) return
        cleanupPtys(collectTerminalPtyIds(project.terminals))
        const projects = state.projects.filter((p) => p.id !== id)
        const groups = state.groups.map((g) =>
          g.id === project.groupId
            ? { ...g, projectIds: g.projectIds.filter((pid) => pid !== id) }
            : g,
        )
        const ungroupedOrder = state.ungroupedOrder.filter((pid) => pid !== id)
        const containers = state.workspace.containers.filter((c) => c.projectId !== id)
        const recentProjectIds = (state.workspace.recentProjectIds ?? []).filter(
          (pid) => pid !== id,
        )
        const recentTabs = (state.workspace.recentTabs ?? []).filter(
          (tab) => !(tab.kind === 'project' && tab.id === id),
        )
        const activeProjectId =
          state.activeProjectId === id ? (projects[0]?.id ?? null) : state.activeProjectId
        const tabs = state.workspace.tabs
          .filter(
            (tab) =>
              !(tab.kind === 'project' && tab.sourceId === id) &&
              !(tab.kind === 'terminal' && tab.sourceProjectId === id),
          )
          .map((tab) => ({
            ...tab,
            snapshot: sanitizeWorkspaceSnapshot(tab.snapshot, projects),
          }))
        const tabIds = new Set(tabs.map((tab) => tab.id))
        const activeTabId = tabIds.has(state.workspace.activeTabId ?? '')
          ? state.workspace.activeTabId
          : (tabs[0]?.id ?? null)
        const history = state.workspace.history
          .filter((entry) => tabIds.has(entry.tabId))
          .map((entry) => ({
            ...entry,
            snapshot: sanitizeWorkspaceSnapshot(entry.snapshot, projects),
          }))
        return {
          projects,
          groups,
          ungroupedOrder,
          workspace: {
            ...state.workspace,
            containers,
            recentProjectIds,
            recentTabs,
            tabs,
            activeTabId,
            history,
            historyIndex: Math.min(state.workspace.historyIndex, history.length - 1),
          },
          activeProjectId,
        }
      }),
  }
}
