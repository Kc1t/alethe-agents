import { afterEach, describe, expect, it, vi } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { movePaneToNextTab, movePaneToPreviousTab } from './paneTabMoves'

vi.mock('../terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const pane = { projectId: 'p', terminalId: 't' }

afterEach(() => {
  vi.restoreAllMocks()
})

describe('pane tab moves', () => {
  it('sends the pane to the store action for each direction', () => {
    const state = useProjectsStore.getState()
    const next = vi.spyOn(state, 'moveFocusedPaneToNextTab').mockReturnValue(true)
    const previous = vi.spyOn(state, 'moveFocusedPaneToPreviousTab').mockReturnValue(true)
    expect(movePaneToNextTab(pane)).toBe(true)
    expect(movePaneToPreviousTab(pane)).toBe(true)
    expect(next).toHaveBeenCalledWith('t')
    expect(previous).toHaveBeenCalledWith('t')
  })

  it('reports a pane that is not on screen as not moved', () => {
    expect(movePaneToNextTab(pane)).toBe(false)
    expect(movePaneToPreviousTab(pane)).toBe(false)
  })
})
