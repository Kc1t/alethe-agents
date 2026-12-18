/** Workspace-container actions extracted from the main store. */
import { projectGridContainer } from '../lib/layout/projectGrids'
import {
  clearTerminalPtyIds,
  collectTerminalPtyIds,
  newContainer,
  rememberProjectTab,
  rememberWorkspaceTab,
  touchTerminalUsage,
} from '../lib/terminals/terminalFactory'
import { cleanupPtys } from '../lib/terminals/terminalLifecycle'
import type { ProjectsState } from './projectsStore'
import type { SliceCtx } from './projectsStore.slices'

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
