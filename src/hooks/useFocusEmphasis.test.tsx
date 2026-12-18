import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

import { ExpandFocusButton } from '../components/WorkspaceView/ExpandFocusButton'
import { DEFAULT_PREFERENCES, EMPTY_PROJECTS_FILE, type Project } from '../lib/types'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'
import { onScreenCellCount } from './useFocusEmphasis'

const project = (id: string, paneIds: string[], groups: string[][] = []) =>
  ({
    id,
    terminals: paneIds.map((paneId) => ({ id: paneId })),
    paneGroups: groups.map((paneIds, index) => ({ id: `g${index}`, paneIds })),
  }) as unknown as Project

const container = (projectId: string, paneIds: string[], collapsed = false) => ({
  projectId,
  paneIds,
  collapsed,
  internalLayout: 'auto' as const,
  size: 0,
  lastUsedAt: 0,
})

const screenState = (
  containers: ReturnType<typeof container>[],
  projects: Project[],
  preferences: Partial<typeof DEFAULT_PREFERENCES> = {},
) => ({
  projects,
  workspace: { containers },
  preferences: { ...DEFAULT_PREFERENCES, ...preferences },
})

describe('on-screen pane count', () => {
  const a = project('a', ['a1', 'a2', 'a3'], [['a2', 'a3']])
  const b = project('b', ['b1', 'b2', 'b3'])

  it('counts a pane group as one cell and skips collapsed containers', () => {
    expect(onScreenCellCount(screenState([container('a', ['a1', 'a2', 'a3'])], [a]))).toBe(2)
    expect(
      onScreenCellCount(
        screenState(
          [container('a', ['a1', 'a2', 'a3']), container('b', ['b1', 'b2', 'b3'], true)],
          [a, b],
        ),
      ),
    ).toBe(2)
  })

  it('counts collapsed containers in flat mode and one pane when isolated', () => {
    const containers = [container('a', ['a1']), container('b', ['b1', 'b2', 'b3'], true)]
    expect(onScreenCellCount(screenState(containers, [a, b], { workspaceFlat: true }))).toBe(4)
    expect(
      onScreenCellCount(
        screenState(containers, [a, b], { fullscreenContainerId: 'b', isolatedPaneId: 'b2' }),
      ),
    ).toBe(1)
    expect(onScreenCellCount(screenState(containers, [a, b], { fullscreenContainerId: 'b' }))).toBe(
      3,
    )
  })
})

describe('expand button on the pane header', () => {
  const ids = ['p1', 'p2', 'p3', 'p4', 'p5']

  beforeEach(() => {
    useProjectsStore.setState({
      ...structuredClone(EMPTY_PROJECTS_FILE),
      projects: [project('p', ids)],
      workspace: { ...EMPTY_PROJECTS_FILE.workspace, containers: [container('p', ids)] },
    })
    useUiStore.setState({ activeTerminal: { projectId: 'p', terminalId: 'p2' } })
  })

  afterEach(cleanup)

  it('shows only on the expanded pane while the mode is on, and turns it off', () => {
    const { rerender } = render(<ExpandFocusButton terminalId="p2" className="" />)
    expect(screen.queryByRole('button')).toBeNull()
    act(() => useProjectsStore.getState().setPreferences({ expandFocusedPane: true }))
    rerender(<ExpandFocusButton terminalId="p1" className="" />)
    expect(screen.queryByRole('button')).toBeNull()
    rerender(<ExpandFocusButton terminalId="p2" className="" />)
    act(() => screen.getByRole('button', { pressed: true }).click())
    expect(useProjectsStore.getState().preferences.expandFocusedPane).toBe(false)
  })

  it('stays hidden with fewer than five panes on screen', () => {
    act(() => {
      useProjectsStore.getState().setPreferences({ expandFocusedPane: true })
      useProjectsStore.setState((state) => ({
        workspace: { ...state.workspace, containers: [container('p', ids.slice(0, 4))] },
      }))
    })
    render(<ExpandFocusButton terminalId="p2" className="" />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
