import { describe, expect, it } from 'vitest'

import type { Group, Project } from '../types'
import {
  inSidebarOrder,
  placeSidebarRootItem,
  rootGroupIds,
  sidebarRootItems,
  withRootGroupsInOrder,
} from './sidebarOrder'

const group = (id: string, parentGroupId: string | null = null, projectIds: string[] = []) =>
  ({ id, name: id, color: '', collapsed: false, projectIds, parentGroupId, createdAt: 0 }) as Group
const project = (id: string, groupId: string | null = null) =>
  ({ id, name: id, groupId, terminals: [] }) as unknown as Project
const ids = (items: { kind: string; id: string }[]) =>
  items.map((item) => `${item.kind}:${item.id}`)

describe('sidebar root order', () => {
  it('keeps groups above projects until an order is saved', () => {
    expect(ids(sidebarRootItems(['a', 'b'], ['x', 'y']))).toEqual([
      'group:a',
      'group:b',
      'project:x',
      'project:y',
    ])
  })

  it('interleaves saved items, drops stale ones and appends new ones', () => {
    const items = sidebarRootItems(
      ['a', 'b', 'c'],
      ['x', 'y', 'z'],
      ['project:x', 'group:gone', 'group:a', 'project:y', 'project:gone', 'nonsense'],
    )
    expect(ids(items)).toEqual([
      'project:x',
      'group:a',
      'project:y',
      'group:b',
      'group:c',
      'project:z',
    ])
  })

  it('fills each kind in its own list order, so reorders elsewhere still apply', () => {
    const items = sidebarRootItems(['a'], ['y', 'x'], ['project:x', 'group:a', 'project:y'])
    expect(ids(items)).toEqual(['project:y', 'group:a', 'project:x'])
  })

  it('places an item before or after a target', () => {
    const items = sidebarRootItems(['a'], ['x', 'y'], ['group:a', 'project:x', 'project:y'])
    expect(
      ids(
        placeSidebarRootItem(
          items,
          { kind: 'group', id: 'a' },
          { kind: 'project', id: 'y' },
          'after',
        ),
      ),
    ).toEqual(['project:x', 'project:y', 'group:a'])
    expect(
      ids(
        placeSidebarRootItem(
          items,
          { kind: 'project', id: 'y' },
          { kind: 'group', id: 'a' },
          'before',
        ),
      ),
    ).toEqual(['project:y', 'group:a', 'project:x'])
    expect(
      ids(
        placeSidebarRootItem(
          items,
          { kind: 'project', id: 'z' },
          { kind: 'group', id: 'gone' },
          'before',
        ),
      ),
    ).toEqual(['group:a', 'project:x', 'project:y', 'project:z'])
  })

  it('reorders root groups and leaves nested ones where they are', () => {
    const groups = [group('a'), group('child', 'a'), group('b')]
    expect(rootGroupIds(groups)).toEqual(['a', 'b'])
    const reordered = withRootGroupsInOrder(groups, [
      { kind: 'group', id: 'b' },
      { kind: 'project', id: 'x' },
      { kind: 'group', id: 'a' },
    ])
    expect(reordered.map((item) => item.id)).toEqual(['b', 'child', 'a'])
  })

  it('lists projects for plugins in the saved root order', () => {
    const groups = [group('a', null, ['p1'])]
    const projects = [project('p1', 'a'), project('x'), project('y')]
    const ordered = inSidebarOrder(
      projects,
      groups,
      ['y', 'x'],
      ['project:y', 'group:a', 'project:x'],
    )
    expect(ordered.map((item) => item.id)).toEqual(['y', 'p1', 'x'])
  })
})
