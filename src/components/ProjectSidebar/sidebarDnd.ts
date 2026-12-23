import {
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  pointerWithin,
} from '@dnd-kit/core'

import { DEFAULT_GRID_ID } from '../../lib/layout/projectGrids'
import {
  projectDropGroupId,
  sidebarDragKind,
  type SidebarDropIndicator,
  sidebarInsertionIndex,
} from '../../lib/sidebar/sidebarDrag'
import { visibleRootGroupIds } from '../../lib/sidebar/sidebarOrder'
import type { Group, Project } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'

function isSidebarRow(id: string) {
  return id.startsWith('proj:') || id.startsWith('grp:')
}

export const sidebarCollisionDetection: CollisionDetection = (args) => {
  const kind = sidebarDragKind(String(args.active.id))
  const candidates = pointerWithin(args).filter(({ id }) => {
    const target = String(id)
    if (target === String(args.active.id)) return false
    if (kind === 'terminal') return target.startsWith('proj:') || target.startsWith('pgrid:')
    if (kind === 'project') {
      return isSidebarRow(target) || projectDropGroupId(target) !== undefined
    }
    if (kind === 'group') {
      const sourceId = String(args.active.id).slice('grp:'.length)
      return target !== `group:${sourceId}` && (isSidebarRow(target) || target.startsWith('group:'))
    }
    return false
  })

  const rank = (id: string) => (kind !== 'terminal' && !isSidebarRow(id) ? 1 : 0)

  return candidates.sort((a, b) => {
    const rankDifference = rank(String(a.id)) - rank(String(b.id))
    if (rankDifference !== 0) return rankDifference
    const aRect = args.droppableRects.get(a.id)
    const bRect = args.droppableRects.get(b.id)
    const aArea = aRect ? aRect.width * aRect.height : Number.POSITIVE_INFINITY
    const bArea = bRect ? bRect.width * bRect.height : Number.POSITIVE_INFINITY
    return aArea - bArea
  })
}

export function dropIndicatorForEvent(
  event: DragMoveEvent | DragEndEvent,
): SidebarDropIndicator | null {
  if (!event.over) return null
  const id = String(event.over.id)
  const kind = sidebarDragKind(String(event.active.id))
  if (id.startsWith('group:') || id.startsWith('group-body:') || kind === 'terminal') {
    return { id, edge: 'inside' }
  }

  const activatorEvent = event.activatorEvent
  const pointerY =
    'clientY' in activatorEvent && typeof activatorEvent.clientY === 'number'
      ? activatorEvent.clientY + event.delta.y
      : event.active.rect.current.translated
        ? event.active.rect.current.translated.top + event.active.rect.current.translated.height / 2
        : event.over.rect.top + event.over.rect.height / 2
  const offset = (pointerY - event.over.rect.top) / event.over.rect.height
  if (kind === 'project' && id.startsWith('grp:')) {
    // A project dropped on a group row goes in; the row's edges place it beside the group
    if (offset < 0.3) return { id, edge: 'before' }
    if (offset > 0.7 && event.over.data.current?.collapsed) return { id, edge: 'after' }
    return { id, edge: 'inside' }
  }
  return { id, edge: offset < 0.5 ? 'before' : 'after' }
}

export function isNestedSidebarDrag(
  draggingId: string | null,
  projects: Project[],
  groups: Group[],
): boolean {
  if (draggingId?.startsWith('proj:')) {
    const projectId = draggingId.slice('proj:'.length)
    return (projects.find((project) => project.id === projectId)?.groupId ?? null) !== null
  }
  if (draggingId?.startsWith('grp:')) {
    return !visibleRootGroupIds(groups).includes(draggingId.slice('grp:'.length))
  }
  return false
}

export function handleSidebarDrop(event: DragEndEvent, indicator: SidebarDropIndicator | null) {
  const { active, over } = event
  if (!over || !indicator) return
  const dragged = String(active.id)
  const target = String(over.id)
  if (dragged === target) return
  const store = useProjectsStore.getState()
  const projectById = (id: string) => store.projects.find((project) => project.id === id)
  const groupById = (id: string) => store.groups.find((group) => group.id === id)
  const isRootGroup = (id: string) => visibleRootGroupIds(store.groups).includes(id)
  const edge = indicator.edge === 'inside' ? 'before' : indicator.edge

  if (dragged.startsWith('term:') && target.startsWith('pgrid:')) {
    const [, fromProject, terminalId] = dragged.split(':')
    const [, toProject, gridId] = target.split(':')
    if (fromProject !== toProject) store.moveTerminal(fromProject, terminalId, toProject)
    store.moveTerminalToGrid(toProject, terminalId, gridId)
    return
  }

  if (dragged.startsWith('term:') && target.startsWith('proj:')) {
    const [, fromProject, terminalId] = dragged.split(':')
    const [, toProject] = target.split(':')
    if (fromProject !== toProject) store.moveTerminal(fromProject, terminalId, toProject)
    else store.moveTerminalToGrid(toProject, terminalId, DEFAULT_GRID_ID)
    return
  }

  if (dragged.startsWith('proj:') && target.startsWith('proj:')) {
    const fromId = dragged.slice('proj:'.length)
    const toId = target.slice('proj:'.length)
    const from = projectById(fromId)
    const to = projectById(toId)
    if (!from || !to) return
    if (to.groupId === null) {
      store.moveSidebarRootItem(
        { kind: 'project', id: fromId },
        { kind: 'project', id: toId },
        edge,
      )
      return
    }
    const targetIds = groupById(to.groupId)?.projectIds ?? []
    const targetIndex = targetIds.indexOf(toId)
    if (from.groupId === to.groupId) {
      const sourceIndex = targetIds.indexOf(fromId)
      if (sourceIndex !== -1 && targetIndex !== -1) {
        store.reorderProjectInGroup(
          fromId,
          sourceIndex,
          sidebarInsertionIndex(sourceIndex, targetIndex, edge, true),
        )
      }
      return
    }
    const atIndex =
      targetIndex === -1 ? undefined : sidebarInsertionIndex(0, targetIndex, edge, false)
    store.moveProjectToGroup(fromId, to.groupId, atIndex)
    return
  }

  if (dragged.startsWith('proj:') && target.startsWith('grp:')) {
    const projectId = dragged.slice('proj:'.length)
    const groupId = target.slice('grp:'.length)
    if (indicator.edge === 'inside') {
      store.moveProjectToGroup(projectId, groupId)
    } else if (isRootGroup(groupId)) {
      store.moveSidebarRootItem(
        { kind: 'project', id: projectId },
        { kind: 'group', id: groupId },
        indicator.edge,
      )
    } else {
      store.moveProjectToGroup(projectId, groupById(groupId)?.parentGroupId ?? null)
    }
    return
  }

  const dropGroupId = projectDropGroupId(target)
  if (dragged.startsWith('proj:') && dropGroupId !== undefined) {
    store.moveProjectToGroup(dragged.slice('proj:'.length), dropGroupId)
    return
  }

  if (dragged.startsWith('grp:') && target.startsWith('proj:')) {
    const groupId = dragged.slice('grp:'.length)
    const projectId = target.slice('proj:'.length)
    const parentId = projectById(projectId)?.groupId ?? null
    if (parentId !== null) store.moveGroupToParent(groupId, parentId)
    else
      store.moveSidebarRootItem(
        { kind: 'group', id: groupId },
        { kind: 'project', id: projectId },
        edge,
      )
    return
  }

  // grp:<id> → grp:<id> reorders groups among the target's siblings.
  if (dragged.startsWith('grp:') && target.startsWith('grp:')) {
    const fromId = dragged.slice('grp:'.length)
    const toId = target.slice('grp:'.length)
    const from = groupById(fromId)
    const to = groupById(toId)
    if (!from || !to) return
    if (isRootGroup(toId)) {
      store.moveSidebarRootItem({ kind: 'group', id: fromId }, { kind: 'group', id: toId }, edge)
      return
    }
    const siblings = store.groups.filter((group) => group.parentGroupId === to.parentGroupId)
    const targetIndex = siblings.findIndex((group) => group.id === toId)
    const sourceIndex = siblings.findIndex((group) => group.id === fromId)
    const sameParent = from.parentGroupId === to.parentGroupId
    const atIndex = sidebarInsertionIndex(sourceIndex, targetIndex, edge, sameParent)
    store.moveGroupToParent(fromId, to.parentGroupId, atIndex)
    return
  }

  if (dragged.startsWith('grp:') && target.startsWith('group:')) {
    const [, srcGroupId] = dragged.split(':')
    const [, parentId] = target.split(':')
    store.moveGroupToParent(srcGroupId, parentId === 'ungrouped' ? null : parentId)
  }
}
