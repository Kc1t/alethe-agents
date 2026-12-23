import { afterEach, describe, expect, it, vi } from 'vitest'

import { registerPanelGroup, resizedPanelLayout } from './panelGroupRegistry'
import { PANE_RESIZE_STEP_PERCENT, resizePaneElement } from './paneResize'

describe('resizedPanelLayout', () => {
  it('grows one panel and shrinks the others in proportion', () => {
    expect(resizedPanelLayout({ a: 50, b: 30, c: 20 }, 'a', 10)).toEqual({ a: 60, b: 24, c: 16 })
  })

  it('returns null when the panel is unknown or cannot change', () => {
    expect(resizedPanelLayout({ a: 50, b: 50 }, 'x', 5)).toBeNull()
    expect(resizedPanelLayout({ a: 100 }, 'a', 5)).toBeNull()
  })
})

// <row group "cols"> [panel left: <column group "rows"> [panel top: pane][panel bottom]] [panel right]
function buildLayout(): HTMLElement {
  document.body.innerHTML = `
    <div data-group id="cols" style="flex-direction: row">
      <div data-panel id="left">
        <div data-group id="rows" style="flex-direction: column">
          <div data-panel id="top"><div id="pane"></div></div>
          <div data-panel id="bottom"></div>
        </div>
      </div>
      <div data-panel id="right"></div>
    </div>`
  const pane = document.getElementById('pane')
  if (!pane) throw new Error('layout not built')
  return pane
}

type Layout = Record<string, number>

function fakeGroup(layout: Layout) {
  return { getLayout: vi.fn(() => layout), setLayout: vi.fn((next: Layout) => next) }
}

const unregister: (() => void)[] = []

afterEach(() => {
  for (const release of unregister.splice(0)) release()
  document.body.innerHTML = ''
})

describe('resizePaneElement', () => {
  it('resizes the nearest group laid out along the axis', () => {
    const pane = buildLayout()
    const cols = fakeGroup({ left: 50, right: 50 })
    const rows = fakeGroup({ top: 50, bottom: 50 })
    unregister.push(registerPanelGroup('cols', { handle: () => cols, resizable: true }))
    unregister.push(registerPanelGroup('rows', { handle: () => rows, resizable: true }))

    expect(resizePaneElement(pane, 'horizontal', 1)).toBe(true)
    expect(cols.setLayout).toHaveBeenCalledWith({
      left: 50 + PANE_RESIZE_STEP_PERCENT,
      right: 50 - PANE_RESIZE_STEP_PERCENT,
    })
    expect(resizePaneElement(pane, 'vertical', -1)).toBe(true)
    const [rowsLayout] = rows.setLayout.mock.calls[0]
    expect(rowsLayout.top).toBeCloseTo(50 - PANE_RESIZE_STEP_PERCENT)
    expect(rowsLayout.bottom).toBeCloseTo(50 + PANE_RESIZE_STEP_PERCENT)
  })

  it('leaves a frozen group alone', () => {
    const pane = buildLayout()
    const rows = fakeGroup({ top: 50, bottom: 50 })
    unregister.push(registerPanelGroup('rows', { handle: () => rows, resizable: false }))
    expect(resizePaneElement(pane, 'vertical', 1)).toBe(false)
    expect(rows.setLayout).not.toHaveBeenCalled()
  })
})
