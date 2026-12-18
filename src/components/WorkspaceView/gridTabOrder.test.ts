import { describe, expect, it } from 'vitest'

import { gridTabDropTarget } from './gridTabOrder'

const tabs = [
  { id: 'a', left: 0, right: 100 },
  { id: 'b', left: 100, right: 200 },
  { id: 'c', left: 200, right: 300 },
]

describe('grid tab drop target', () => {
  it('lands before the first tab whose middle is past the pointer', () => {
    expect(gridTabDropTarget(tabs, 'c', 40)).toBe('a')
    expect(gridTabDropTarget(tabs, 'a', 260)).toBe(null)
    expect(gridTabDropTarget(tabs, 'a', 180)).toBe('c')
  })

  it('reports no move when the tab would stay where it is', () => {
    expect(gridTabDropTarget(tabs, 'b', 140)).toBeUndefined()
    expect(gridTabDropTarget(tabs, 'c', 280)).toBeUndefined()
    expect(gridTabDropTarget(tabs, 'missing', 10)).toBeUndefined()
  })
})
