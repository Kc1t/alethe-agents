import { beforeEach, describe, expect, it, vi } from 'vitest'

import { EMPTY_PROJECTS_FILE } from '../lib/types'
import { useProjectsStore } from './projectsStore'
import { migrate } from './projectsStore.migrations'

vi.mock('../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const store = () => useProjectsStore.getState()

beforeEach(() => {
  useProjectsStore.setState({
    ...structuredClone(EMPTY_PROJECTS_FILE),
    rootOrder: undefined,
    hydrated: false,
  })
})

describe('free root order', () => {
  it('puts a group between ungrouped projects', () => {
    const x = store().createProject({ name: 'X' })
    const y = store().createProject({ name: 'Y' })
    const group = store().createGroup('G')
    store().moveSidebarRootItem(
      { kind: 'group', id: group.id },
      { kind: 'project', id: y.id },
      'before',
    )
    expect(store().rootOrder).toEqual([`project:${x.id}`, `group:${group.id}`, `project:${y.id}`])
    expect(store().ungroupedOrder).toEqual([x.id, y.id])
  })

  it('takes a project out of its group when it lands among root items', () => {
    const group = store().createGroup('G')
    const inside = store().createProject({ name: 'Inside', groupId: group.id })
    const root = store().createProject({ name: 'Root' })
    store().moveSidebarRootItem(
      { kind: 'project', id: inside.id },
      { kind: 'project', id: root.id },
      'after',
    )
    expect(store().projects.find((p) => p.id === inside.id)?.groupId).toBeNull()
    expect(store().groups[0].projectIds).toEqual([])
    expect(store().ungroupedOrder).toEqual([root.id, inside.id])
    expect(store().rootOrder).toEqual([
      `group:${group.id}`,
      `project:${root.id}`,
      `project:${inside.id}`,
    ])
  })

  it('lifts a nested group to the root and keeps root groups in display order', () => {
    const a = store().createGroup('A')
    const child = store().createGroup('Child', undefined, a.id)
    const b = store().createGroup('B')
    store().moveSidebarRootItem(
      { kind: 'group', id: child.id },
      { kind: 'group', id: a.id },
      'before',
    )
    expect(store().groups.find((g) => g.id === child.id)?.parentGroupId).toBeNull()
    expect(store().groups.map((g) => g.id)).toEqual([child.id, a.id, b.id])
  })

  it('loads a saved order and ignores anything that is not a token', () => {
    const file = migrate({ ...EMPTY_PROJECTS_FILE, rootOrder: ['group:a', 3, 'project:b'] })
    expect(file.rootOrder).toEqual(['group:a', 'project:b'])
    expect(migrate({ ...EMPTY_PROJECTS_FILE }).rootOrder).toBeUndefined()
  })
})
