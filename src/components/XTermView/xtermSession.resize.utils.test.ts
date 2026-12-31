import { describe, expect, it } from 'vitest'

import { GRID_RESIZING_ATTRIBUTE } from '../../lib/layout/gridLayout'
import { isDividerDragging } from './xtermSession.resize.utils'

describe('isDividerDragging', () => {
  it('detects an active separator in an ancestor group', () => {
    const group = document.createElement('div')
    group.setAttribute('data-group', '')
    const separator = document.createElement('div')
    separator.setAttribute('data-separator', 'active')
    const pane = document.createElement('div')
    group.append(separator, pane)
    document.body.append(group)

    expect(isDividerDragging(pane)).toBe(true)
    document.body.innerHTML = ''
  })

  it('detects a resizing grid ancestor', () => {
    const grid = document.createElement('div')
    grid.setAttribute(GRID_RESIZING_ATTRIBUTE, '')
    const pane = document.createElement('div')
    grid.append(pane)
    document.body.append(grid)

    expect(isDividerDragging(pane)).toBe(true)
    document.body.innerHTML = ''
  })

  it('returns false when no separator or resizing grid is active', () => {
    expect(isDividerDragging(document.createElement('div'))).toBe(false)
  })
})
