import type { Group, Project, Terminal, WorkspaceContainer } from '../lib/types'
import type { ProjectsState } from './projectsStore.types'

/* ------------ selectors ------------ */

export function selectProjectsById(state: ProjectsState): Map<string, Project> {
  return new Map(state.projects.map((p) => [p.id, p]))
}

/** Map de group.id → Group. */
export function selectGroupsById(state: ProjectsState): Map<string, Group> {
  return new Map(state.groups.map((g) => [g.id, g]))
}

export function selectActiveProject(state: ProjectsState): Project | null {
  if (!state.activeProjectId) return null
  return state.projects.find((p) => p.id === state.activeProjectId) ?? null
}

export function selectActiveContainer(state: ProjectsState): WorkspaceContainer | null {
  if (!state.activeProjectId) return null
  return state.workspace.containers.find((c) => c.projectId === state.activeProjectId) ?? null
}

export function selectFirstWorkspaceTerminal(
  state: ProjectsState,
): { projectId: string; terminalId: string } | null {
  for (const container of state.workspace.containers) {
    if (container.collapsed) continue
    const project = state.projects.find((item) => item.id === container.projectId)
    if (!project) continue
    for (const paneId of container.paneIds) {
      const terminal = project.terminals.find((item) => item.id === paneId)
      if (!terminal || terminal.disabled) continue
      if (terminal.kind && terminal.kind !== 'terminal') continue
      return { projectId: project.id, terminalId: terminal.id }
    }
  }
  return null
}

export type RecentTerminalEntry = {
  projectId: string
  projectName: string
  projectColor: string | undefined
  terminal: Terminal
  lastUsedAt: number
}

export function selectRecentTerminals(n: number) {
  return (state: ProjectsState): RecentTerminalEntry[] => {
    const entries: RecentTerminalEntry[] = []
    for (const p of state.projects) {
      for (const t of p.terminals) {
        entries.push({
          projectId: p.id,
          projectName: p.name,
          projectColor: p.color,
          terminal: t,
          lastUsedAt: t.lastUsedAt ?? 0,
        })
      }
    }
    entries.sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    return entries.slice(0, n)
  }
}
