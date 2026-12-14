import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import {
  computeVisibleFocusedPtyIds,
  usePtyPanelOnScreen,
  usePtyPanelVisible,
} from './ptyVisibility'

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

describe('usePtyPanelVisible', () => {
  const showPanes = () => {
    useProjectsStore.setState({
      projects: [{ id: 'p1', terminals: [terminal('shown'), terminal('kept')] }],
      workspace: { containers: [{ projectId: 'p1', paneIds: ['shown'], collapsed: false }] },
      preferences: { ...initialProjects.preferences, isolatedPaneId: null },
    } as unknown as Partial<ReturnType<typeof useProjectsStore.getState>>)
    useUiStore.setState({ activeView: 'workspace', keptAlivePaneIds: [] })
  }

  it('follows the workspace view and kept-alive panes', () => {
    showPanes()
    const shown = renderHook(() => usePtyPanelVisible('shown-pty'))
    const kept = renderHook(() => usePtyPanelVisible('kept-pty'))
    const keptOnScreen = renderHook(() => usePtyPanelOnScreen('kept-pty'))
    expect(shown.result.current).toBe(true)
    expect(kept.result.current).toBe(false)

    act(() => useUiStore.setState({ keptAlivePaneIds: ['kept'] }))
    expect(kept.result.current).toBe(true)
    expect(keptOnScreen.result.current).toBe(false)

    act(() => useUiStore.setState({ activeView: 'home' }))
    expect(shown.result.current).toBe(false)
    expect(kept.result.current).toBe(false)

    shown.unmount()
    kept.unmount()
    keptOnScreen.unmount()
  })

  it('does not re-render panes for store changes that leave visibility as it was', () => {
    showPanes()
    let renders = 0
    const hook = renderHook(() => {
      renders += 1
      return usePtyPanelVisible('shown-pty')
    })
    const before = renders

    act(() => useUiStore.setState({ focusedTerminalId: 'kept' }))
    act(() => useUiStore.setState({ inspectorPtyId: null }))
    act(() =>
      useProjectsStore.setState({ preferences: { ...useProjectsStore.getState().preferences } }),
    )

    expect(renders).toBe(before)
    expect(hook.result.current).toBe(true)
    hook.unmount()
  })

  it('shares one subscription per store across every pane', () => {
    showPanes()
    const uiSubscribe = vi.spyOn(useUiStore, 'subscribe')
    const projectsSubscribe = vi.spyOn(useProjectsStore, 'subscribe')
    const hooks = ['shown-pty', 'kept-pty', 'other-pty'].map((id) =>
      renderHook(() => usePtyPanelVisible(id)),
    )

    expect(uiSubscribe).toHaveBeenCalledTimes(1)
    expect(projectsSubscribe).toHaveBeenCalledTimes(1)

    for (const hook of hooks) hook.unmount()
    uiSubscribe.mockRestore()
    projectsSubscribe.mockRestore()
  })
})
