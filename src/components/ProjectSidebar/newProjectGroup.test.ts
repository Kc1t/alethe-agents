import { describe, expect, it } from 'vitest'

import { newProjectGroupId } from './newProjectGroup'

const groups = [
  { id: 'g1', projectIds: ['p1'] },
  { id: 'g2', projectIds: ['p2'] },
  { id: 'gone', projectIds: ['p3'], archived: true },
]

describe('newProjectGroupId', () => {
  it('prefers the group last expanded in the sidebar', () => {
    expect(newProjectGroupId(groups, 'g2', 'p1')).toBe('g2')
  })

  it("falls back to the active project's group", () => {
    expect(newProjectGroupId(groups, null, 'p1')).toBe('g1')
  })

  it('ignores a remembered group that was deleted or archived', () => {
    expect(newProjectGroupId(groups, 'deleted', 'p2')).toBe('g2')
    expect(newProjectGroupId(groups, 'gone', null)).toBeNull()
  })

  it('returns no group for ungrouped projects or no active project', () => {
    expect(newProjectGroupId(groups, null, 'p9')).toBeNull()
    expect(newProjectGroupId(groups, null, null)).toBeNull()
    expect(newProjectGroupId(groups, null, 'p3')).toBeNull()
  })
})
