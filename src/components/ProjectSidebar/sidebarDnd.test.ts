import type { DragEndEvent } from '@dnd-kit/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { SidebarDropEdge } from '../../lib/sidebar/sidebarDrag'
import { EMPTY_PROJECTS_FILE } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { handleSidebarDrop, isNestedSidebarDrag } from './sidebarDnd'

vi.mock('../../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const store = () => useProjectsStore.getState()

function drop(dragged: string, target: string, edge: SidebarDropEdge) {
  const event = { active: { id: dragged }, over: { id: target } } as unknown as DragEndEvent
  handleSidebarDrop(event, { id: target, edge })
}

beforeEach(() => {
  useProjectsStore.setState({
    ...structuredClone(EMPTY_PROJECTS_FILE),
    rootOrder: undefined,
    hydrated: false,
  })
})

describe('sidebar drops', () => {
  it('places a project above a root group from the top edge of its row', () => {
    const group = store().createGroup('G')
    const project = store().createProject({ name: 'P' })
    drop(`proj:${project.id}`, `grp:${group.id}`, 'before')
    expect(store().rootOrder).toEqual([`project:${project.id}`, `group:${group.id}`])
  })

  it('moves a project into a group from the middle of its row', () => {
    const group = store().createGroup('G')
    const project = store().createProject({ name: 'P' })
    drop(`proj:${project.id}`, `grp:${group.id}`, 'inside')
    expect(store().projects[0].groupId).toBe(group.id)
    expect(isNestedSidebarDrag(`proj:${project.id}`, store().projects, store().groups)).toBe(true)
  })

  it('puts a group after a root project', () => {
    const group = store().createGroup('G')
    const project = store().createProject({ name: 'P' })
    drop(`grp:${group.id}`, `proj:${project.id}`, 'after')
    expect(store().rootOrder).toEqual([`project:${project.id}`, `group:${group.id}`])
  })

  it('takes a project out of its group when dropped beside a root project', () => {
    const group = store().createGroup('G')
    const inside = store().createProject({ name: 'Inside', groupId: group.id })
    const root = store().createProject({ name: 'Root' })
    drop(`proj:${inside.id}`, `proj:${root.id}`, 'before')
    expect(store().projects.find((p) => p.id === inside.id)?.groupId).toBeNull()
    expect(store().rootOrder).toEqual([
      `group:${group.id}`,
      `project:${inside.id}`,
      `project:${root.id}`,
    ])
  })
})
