import type { Group } from '../../lib/types'

/** Every project in a group and in its nested groups. */
export function collectGroupProjectIds(groupId: string, groups: Group[]): Set<string> {
  const result = new Set<string>()
  const queue = [groupId]
  while (queue.length > 0) {
    const current = queue.shift()!
    const group = groups.find((g) => g.id === current)
    if (!group) continue
    for (const projectId of group.projectIds) result.add(projectId)
    for (const child of groups) {
      if (child.parentGroupId === current) queue.push(child.id)
    }
  }
  return result
}
