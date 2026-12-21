import { describe, expect, it } from 'vitest'

import { nearestPaneInDirection, type PaneBox, visiblePaneBoxes } from './paneDirection'

function box(id: string, left: number, top: number, right: number, bottom: number): PaneBox {
  return { projectId: 'p', terminalId: id, left, top, right, bottom }
}

// a | b
// -----
//   c
const a = box('a', 0, 0, 100, 100)
const b = box('b', 102, 0, 200, 100)
const c = box('c', 0, 102, 200, 200)
const boxes = [a, b, c]

describe('nearestPaneInDirection', () => {
  it('finds the neighbour on each side', () => {
    expect(nearestPaneInDirection(a, boxes, 'right')?.terminalId).toBe('b')
    expect(nearestPaneInDirection(b, boxes, 'left')?.terminalId).toBe('a')
    expect(nearestPaneInDirection(a, boxes, 'down')?.terminalId).toBe('c')
    expect(nearestPaneInDirection(c, boxes, 'up')?.terminalId).toBe('a')
  })

  it('returns null at the edge of the layout', () => {
    expect(nearestPaneInDirection(a, boxes, 'left')).toBeNull()
    expect(nearestPaneInDirection(a, boxes, 'up')).toBeNull()
    expect(nearestPaneInDirection(c, boxes, 'down')).toBeNull()
  })

  it('prefers a pane that shares the span over a closer diagonal one', () => {
    const left = box('left', 0, 0, 100, 300)
    const diagonal = box('diagonal', 101, 310, 200, 400)
    const aligned = box('aligned', 150, 0, 250, 300)
    expect(nearestPaneInDirection(left, [left, diagonal, aligned], 'right')?.terminalId).toBe(
      'aligned',
    )
  })
})

describe('visiblePaneBoxes', () => {
  it('skips panes on a hidden tab and pane group wrappers', () => {
    document.body.innerHTML = `
      <div data-pane-id="group" data-pane-project-id="p">
        <div data-pane-id="inner" data-pane-project-id="p"></div>
      </div>
      <div aria-hidden="true"><div data-pane-id="hidden" data-pane-project-id="p"></div></div>
    `
    for (const element of document.querySelectorAll<HTMLElement>('[data-pane-id]')) {
      element.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 10, height: 10 })
    }
    expect(visiblePaneBoxes().map((item) => item.terminalId)).toEqual(['inner'])
    document.body.innerHTML = ''
  })
})
