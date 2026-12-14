import { sidebarRootItems, visibleRootGroupIds } from '../../../../lib/sidebar/sidebarOrder'
import { sidebarTerminalDisplayName } from '../../../../lib/terminals/terminalFactory'
import type { AgentType, Group, Project, Terminal } from '../../../../lib/types'

const PREVIEW_ROW_LIMIT = 9
const PREVIEW_SESSIONS_PER_PROJECT = 2
const PREVIEW_TAB_LIMIT = 3

export type PreviewProject = { id: string; name: string; color?: string; iconUrl?: string }

export type PreviewRow =
  | { kind: 'group'; id: string; name: string; depth: number }
  | ({ kind: 'project'; depth: number } & PreviewProject)
  | { kind: 'session'; id: string; name: string; agent: AgentType; depth: number }

export type PreviewWorkspace = {
  rows: PreviewRow[]
  tabs: PreviewProject[]
  focus: { project: string; session: string; agent: AgentType } | null
}

export type PreviewSource = {
  projects: Project[]
  groups: Group[]
  ungroupedOrder: string[]
  rootOrder?: string[]
}

const SAMPLE_WORKSPACE: PreviewWorkspace = {
  rows: [
    { kind: 'project', id: 'sample-app', name: 'my-app', depth: 0 },
    { kind: 'session', id: 'sample-claude', name: 'claude', agent: 'claude', depth: 1 },
    { kind: 'session', id: 'sample-shell', name: 'shell', agent: 'shell', depth: 1 },
    { kind: 'project', id: 'sample-api', name: 'api', depth: 0 },
    { kind: 'session', id: 'sample-codex', name: 'codex', agent: 'codex', depth: 1 },
  ],
  tabs: [
    { id: 'sample-app', name: 'my-app' },
    { id: 'sample-api', name: 'api' },
  ],
  focus: { project: 'my-app', session: 'claude', agent: 'claude' },
}

function sessionAgent(terminal: Terminal): AgentType {
  const tab = terminal.tabs.find((item) => item.id === terminal.activeTabId) ?? terminal.tabs[0]
  return tab?.type ?? 'shell'
}

function projectOf(project: Project): PreviewProject {
  return { id: project.id, name: project.name, color: project.color, iconUrl: project.iconUrl }
}

// The preview mirrors the user's own sidebar, so a theme is judged on real names and agents
export function previewWorkspace(source: PreviewSource): PreviewWorkspace {
  const live = source.projects.filter((project) => !project.archived && !project.hidden)
  if (live.length === 0) return SAMPLE_WORKSPACE
  const projectsById = new Map(live.map((project) => [project.id, project]))
  const groupsById = new Map(source.groups.map((group) => [group.id, group]))
  const ungrouped = source.ungroupedOrder.filter((id) => projectsById.get(id)?.groupId === null)
  const rows: PreviewRow[] = []
  const ordered: Project[] = []
  let focus: PreviewWorkspace['focus'] = null

  const addProject = (project: Project, depth: number) => {
    ordered.push(project)
    if (rows.length >= PREVIEW_ROW_LIMIT) return
    rows.push({ kind: 'project', depth, ...projectOf(project) })
    for (const terminal of project.terminals.slice(0, PREVIEW_SESSIONS_PER_PROJECT)) {
      if (rows.length >= PREVIEW_ROW_LIMIT) return
      const name = sidebarTerminalDisplayName(terminal, null)
      const agent = sessionAgent(terminal)
      rows.push({ kind: 'session', id: terminal.id, name, agent, depth: depth + 1 })
      focus ??= { project: project.name, session: name, agent }
    }
  }

  for (const item of sidebarRootItems(
    visibleRootGroupIds(source.groups),
    ungrouped,
    source.rootOrder,
  )) {
    if (item.kind === 'project') {
      const project = projectsById.get(item.id)
      if (project) addProject(project, 0)
      continue
    }
    const group = groupsById.get(item.id)
    if (!group) continue
    if (rows.length < PREVIEW_ROW_LIMIT)
      rows.push({ kind: 'group', id: group.id, name: group.name, depth: 0 })
    for (const id of group.projectIds) {
      const project = projectsById.get(id)
      if (project) addProject(project, 1)
    }
  }

  return { rows, tabs: ordered.slice(0, PREVIEW_TAB_LIMIT).map(projectOf), focus }
}
