import type { Group, Project } from '../types'

export type SidebarRootItem = { kind: 'group' | 'project'; id: string }

export function rootOrderToken(item: SidebarRootItem): string {
  return `${item.kind}:${item.id}`
}

function parseRootOrderToken(token: string): SidebarRootItem | null {
  const split = token.indexOf(':')
  const kind = token.slice(0, split)
  if (split < 1 || (kind !== 'group' && kind !== 'project')) return null
  return { kind, id: token.slice(split + 1) }
}

export function rootGroupIds(groups: Group[]): string[] {
  const ids = new Set(groups.map((group) => group.id))
  return groups
    .filter((group) => group.parentGroupId === null || !ids.has(group.parentGroupId))
    .map((group) => group.id)
}

export function visibleRootGroupIds(groups: Group[]): string[] {
  return rootGroupIds(groups.filter((group) => !group.archived))
}

// rootOrder decides where groups sit among projects; each kind keeps its own list's order
export function sidebarRootItems(
  groupIds: string[],
  projectIds: string[],
  rootOrder: string[] = [],
): SidebarRootItem[] {
  const known = { group: new Set(groupIds), project: new Set(projectIds) }
  const placed = new Set<string>()
  const slots: SidebarRootItem['kind'][] = []
  for (const token of rootOrder) {
    const item = parseRootOrderToken(token)
    if (!item || placed.has(token) || !known[item.kind].has(item.id)) continue
    placed.add(token)
    slots.push(item.kind)
  }
  const isPlaced = (kind: SidebarRootItem['kind']) => (id: string) =>
    placed.has(rootOrderToken({ kind, id }))
  const queues = {
    group: groupIds.filter(isPlaced('group')),
    project: projectIds.filter(isPlaced('project')),
  }
  return [
    ...slots.map((kind) => ({ kind, id: queues[kind].shift()! })),
    ...groupIds
      .filter((id) => !isPlaced('group')(id))
      .map((id) => ({ kind: 'group' as const, id })),
    ...projectIds
      .filter((id) => !isPlaced('project')(id))
      .map((id) => ({ kind: 'project' as const, id })),
  ]
}

export function placeSidebarRootItem(
  items: SidebarRootItem[],
  moved: SidebarRootItem,
  target: SidebarRootItem,
  edge: 'before' | 'after',
): SidebarRootItem[] {
  const same = (a: SidebarRootItem, b: SidebarRootItem) => a.kind === b.kind && a.id === b.id
  const rest = items.filter((item) => !same(item, moved))
  const index = rest.findIndex((item) => same(item, target))
  if (index === -1) return [...rest, moved]
  rest.splice(edge === 'after' ? index + 1 : index, 0, moved)
  return rest
}

export function withRootGroupsInOrder(groups: Group[], items: SidebarRootItem[]): Group[] {
  const roots = new Set(rootGroupIds(groups))
  const byId = new Map(groups.map((group) => [group.id, group]))
  const ordered = items
    .filter((item) => item.kind === 'group' && roots.has(item.id))
    .map((item) => byId.get(item.id)!)
  if (ordered.length !== roots.size) return groups
  let next = 0
  return groups.map((group) => (roots.has(group.id) ? ordered[next++] : group))
}

// Root items in sidebar order, each group depth-first (sub-groups before its own projects).
export function inSidebarOrder(
  projects: Project[],
  groups: Group[],
  ungroupedOrder: string[],
  rootOrder?: string[],
): Project[] {
  const byId = new Map(projects.map((project) => [project.id, project]))
  const visible = groups.filter((group) => !group.archived)
  const visibleIds = new Set(visible.map((group) => group.id))
  const children = new Map<string | null, Group[]>()
  for (const group of visible) {
    const parent =
      group.parentGroupId && visibleIds.has(group.parentGroupId) ? group.parentGroupId : null
    children.set(parent, [...(children.get(parent) ?? []), group])
  }
  const archivedGroupProjects = new Set(
    groups.filter((group) => group.archived).flatMap((group) => group.projectIds),
  )
  const ordered: Project[] = []
  const seen = new Set<string>()
  const add = (id: string) => {
    const project = byId.get(id)
    if (!project || project.hidden || seen.has(id)) return
    seen.add(id)
    ordered.push(project)
  }
  const walk = (group: Group) => {
    for (const child of children.get(group.id) ?? []) walk(child)
    for (const id of group.projectIds) add(id)
  }
  const groupById = new Map(visible.map((group) => [group.id, group]))
  const rootGroups = (children.get(null) ?? []).map((group) => group.id)
  for (const item of sidebarRootItems(rootGroups, ungroupedOrder, rootOrder)) {
    if (item.kind === 'project') add(item.id)
    else walk(groupById.get(item.id)!)
  }
  for (const project of projects) {
    if (!archivedGroupProjects.has(project.id)) add(project.id)
  }
  return ordered
}
