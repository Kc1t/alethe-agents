import type { Group } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'

type GroupRef = Pick<Group, 'id' | 'projectIds' | 'archived'>

/**
 * Group a "new project" opened from the sidebar toolbar starts in: the group the user last
 * expanded in the sidebar, else the active project's group, else none. Archived or deleted groups
 * never qualify.
 */
export function newProjectGroupId(
  groups: readonly GroupRef[],
  lastGroupId: string | null,
  activeProjectId: string | null,
): string | null {
  const live = groups.filter((group) => !group.archived)
  if (lastGroupId && live.some((group) => group.id === lastGroupId)) return lastGroupId
  if (!activeProjectId) return null
  return live.find((group) => group.projectIds.includes(activeProjectId))?.id ?? null
}

/** Records a group expanded in the sidebar; collapsing it again forgets it. */
export function rememberSidebarGroup(group: Pick<Group, 'id' | 'collapsed'>) {
  const ui = useUiStore.getState()
  if (group.collapsed) ui.setLastSidebarGroupId(group.id)
  else if (ui.lastSidebarGroupId === group.id) ui.setLastSidebarGroupId(null)
}

/** Opens the new-project modal preselecting the group from `newProjectGroupId`. */
export function openNewProjectFromSidebar() {
  const { groups, activeProjectId } = useProjectsStore.getState()
  const ui = useUiStore.getState()
  const last = ui.lastSidebarGroupId
  const groupId = newProjectGroupId(groups, last, activeProjectId)
  if (last && groupId !== last) ui.setLastSidebarGroupId(null)
  ui.openModal_('newProject', groupId ? { groupId } : undefined)
}
