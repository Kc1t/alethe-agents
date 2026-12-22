import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { expectLaunch, launchOutcome } from '../../lib/terminals/agentLaunches'
import { loadedStore, projectOf, tabOf, terminalOf } from '../../lib/workspaceControl/testUtils'
import { useBackgroundTabsStore } from '../../stores/backgroundTabsStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { BackgroundTerminals } from '.'

vi.mock('../TerminalPane/TabTerminal', () => ({
  TabTerminal: ({ tab, onExit }: { tab: { id: string }; onExit: () => void }) => (
    <button type="button" onClick={onExit}>
      {tab.id}
    </button>
  ),
}))

const PTY = 'pty-1'
const TAB = { projectId: 'p1', terminalId: 'pane-tab-1', tabId: 'tab-1' }
const background = () => useBackgroundTabsStore.getState()
const running = () => screen.queryByText('tab-1')

beforeEach(() => {
  useBackgroundTabsStore.setState({ tabs: [], shown: {} })
  useTerminalsStore.getState().reset()
  const tab = tabOf('tab-1', { ptyId: PTY })
  useProjectsStore.setState(loadedStore(projectOf([terminalOf(tab)])))
})

describe('terminals that run out of sight', () => {
  it('runs one only while no pane shows it', () => {
    const { container } = render(<BackgroundTerminals />)
    expect(container).toBeEmptyDOMElement()
    act(() => background().keep(TAB))
    expect(running()).toBeInTheDocument()
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true')

    let hide = () => {}
    act(() => {
      hide = background().show('tab-1', () => undefined)
    })
    expect(running()).not.toBeInTheDocument()
    // The person moved to another project: it goes on out of sight.
    act(() => hide())
    expect(running()).toBeInTheDocument()
  })

  it('forgets one whose process ended or was suspended', () => {
    render(<BackgroundTerminals />)
    act(() => background().keep(TAB))
    act(() => running()?.click())
    expect(background().tabs).toEqual([])

    act(() => {
      useTerminalsStore.getState().registerPty(PTY)
      background().keep(TAB)
    })
    act(() => useTerminalsStore.getState().markSuspended(PTY))
    expect(background().tabs).toEqual([])
  })

  it('keeps one that is being started again after it was suspended', () => {
    useTerminalsStore.getState().registerPty(PTY)
    useTerminalsStore.getState().markSuspended(PTY)
    render(<BackgroundTerminals />)
    act(() => background().restart(TAB))
    expect(running()).toBeInTheDocument()
  })

  it('tells whoever waits when the person closed it first', async () => {
    render(<BackgroundTerminals />)
    expectLaunch('tab-1')
    const outcome = launchOutcome('tab-1')
    act(() => background().keep(TAB))
    act(() => useProjectsStore.setState(loadedStore(projectOf([]))))
    await expect(outcome).rejects.toThrow('the terminal was closed')
    expect(background().tabs).toEqual([])
  })
})
