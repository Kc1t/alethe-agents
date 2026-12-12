import { afterEach, describe, expect, it } from 'vitest'

import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'
import { computeVisibleFocusedPtyIds } from './ptyVisibility'

const initialProjects = useProjectsStore.getState()

afterEach(() => {
  useUiStore.setState({ inspectorPtyId: null, keptAlivePaneIds: [] })
  useProjectsStore.setState(initialProjects, true)
})

const terminal = (id: string) => ({
  id,
  activeTabId: `${id}-tab`,
  tabs: [{ id: `${id}-tab`, ptyId: `${id}-pty` }],
})

describe('computeVisibleFocusedPtyIds', () => {
  it('reports the inspector overlay’s shell as visible and focused', () => {
    useUiStore.setState({ inspectorPtyId: 'orchestrator-shell-01' })

    const { visible, focused } = computeVisibleFocusedPtyIds()

    // A hidden PTY gets no scrollback replay and has its output stream switched off, which is what
    // made the overlay open blank while still accepting keystrokes.
    expect(visible.has('orchestrator-shell-01')).toBe(true)
    expect(focused.has('orchestrator-shell-01')).toBe(true)
  })

  it('stops reporting it once the overlay closes', () => {
    useUiStore.setState({ inspectorPtyId: 'orchestrator-shell-01' })
    useUiStore.setState({ inspectorPtyId: null })

    const { visible, focused } = computeVisibleFocusedPtyIds()

    expect(visible.has('orchestrator-shell-01')).toBe(false)
    expect(focused.has('orchestrator-shell-01')).toBe(false)
  })

  it('streams kept-alive panes without counting them as on screen', () => {
    useProjectsStore.setState({
      projects: [{ id: 'p1', terminals: [terminal('shown'), terminal('kept')] }],
      workspace: { containers: [{ projectId: 'p1', paneIds: ['shown'], collapsed: false }] },
      preferences: { ...initialProjects.preferences, isolatedPaneId: null },
    } as unknown as Partial<ReturnType<typeof useProjectsStore.getState>>)
    useUiStore.setState({ activeView: 'workspace', keptAlivePaneIds: ['kept'] })

    const { visible, onScreen } = computeVisibleFocusedPtyIds()

    expect([...visible].sort()).toEqual(['kept-pty', 'shown-pty'])
    // A WebGL slot spent on a pane nobody can see is one an on-screen pane goes without.
    expect([...onScreen]).toEqual(['shown-pty'])
  })
})
