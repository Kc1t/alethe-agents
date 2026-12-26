import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { forgetPtyChoicePrompt, recordPtyChoicePromptOutput } from '../lib/pty/ptyChoicePrompt'
import { resetPtyIo } from '../lib/pty/ptyIoClock'
import { makeProject } from '../lib/sync/testing'
import { suspendPty } from '../lib/tauri'
import type { OrchestratorSnapshot } from '../lib/tauri/orchestrator'
import type { Terminal } from '../lib/types'
import { useOrchestratorFeedStore } from '../stores/orchestratorFeedStore'
import { useProjectsStore } from '../stores/projectsStore'
import { useTerminalsStore } from '../stores/terminalsStore'
import { useUiStore } from '../stores/uiStore'
import { suspendIdleAgents } from './useIdleAgentSuspend'

vi.mock('../lib/tauri', () => ({
  suspendPty: vi.fn(async () => true),
  listenMemoryRelief: vi.fn(async () => () => undefined),
}))

const MINUTE = 60_000
const NOW = 50 * 60 * MINUTE

function agentPane(id: string): Terminal {
  return {
    id,
    name: id,
    cwd: 'C:/repo',
    tabs: [
      {
        id: `${id}-tab`,
        type: 'claude',
        name: id,
        cwd: 'C:/repo',
        ptyId: `${id}-pty`,
        sessionId: `${id}-session`,
      },
    ],
    activeTabId: `${id}-tab`,
    disabled: false,
    laneVisible: true,
    lastUsedAt: 0,
  } as Terminal
}

function quietFor(ptyId: string, minutes: number): void {
  useTerminalsStore.getState().registerPty(ptyId)
  useTerminalsStore.setState((state) => ({
    byPtyId: {
      ...state.byPtyId,
      [ptyId]: { ...state.byPtyId[ptyId], status: 'waiting', spawnedAt: NOW - 60 * MINUTE },
    },
  }))
  resetPtyIo(ptyId, NOW - minutes * MINUTE)
}

describe('suspendIdleAgents', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    vi.mocked(suspendPty).mockClear()
    useTerminalsStore.getState().reset()
    useOrchestratorFeedStore.setState({ snapshot: null })
    useUiStore.setState({ focusedTerminalId: null, activeTerminal: null, activeView: 'home' })
    useProjectsStore.setState((state) => ({
      projects: [
        makeProject({ id: 'p', terminals: [agentPane('a'), agentPane('b'), agentPane('c')] }),
      ],
      workspace: { ...state.workspace, containers: [] },
      preferences: { ...state.preferences, idleAgentSuspendMinutes: 15, isolatedPaneId: null },
    }))
    quietFor('a-pty', 20)
    quietFor('b-pty', 20)
    quietFor('c-pty', 5)
  })

  afterEach(() => {
    forgetPtyChoicePrompt('a-pty')
    vi.useRealTimers()
  })

  it('suspends the quiet agents and leaves the focused and recent ones running', () => {
    useUiStore.setState({ focusedTerminalId: 'b' })

    expect(suspendIdleAgents()).toEqual(['a-pty'])
    expect(suspendPty).toHaveBeenCalledWith('a-pty')
    expect(suspendPty).toHaveBeenCalledTimes(1)
  })

  it('leaves every pane on screen running, not only the focused one', () => {
    useProjectsStore.setState((state) => ({
      workspace: {
        ...state.workspace,
        containers: [{ projectId: 'p', paneIds: ['a', 'b'], collapsed: false }],
      },
    }))
    useUiStore.setState({ activeView: 'workspace', focusedTerminalId: 'b' })

    expect(suspendIdleAgents()).toEqual([])
  })

  it.each(['queued', 'running', 'blocked'])(
    'leaves a planner running while one of its workers is %s',
    (status) => {
      useOrchestratorFeedStore.setState({
        snapshot: { jobs: [{ plannerId: 'a-pty', status }] } as OrchestratorSnapshot,
      })

      expect(suspendIdleAgents()).toEqual(['b-pty'])
    },
  )

  it('leaves an agent waiting on a permission prompt running', () => {
    recordPtyChoicePromptOutput('a-pty', '❯ 1. Yes\r\n  2. No, and tell Claude what to do\r\n')

    expect(suspendIdleAgents()).toEqual(['b-pty'])
  })

  it('marks what it suspended so showing the pane again does not wake it', async () => {
    suspendIdleAgents()

    await vi.waitFor(() =>
      expect(useTerminalsStore.getState().byPtyId['a-pty']).toMatchObject({
        parked: true,
        parkReason: 'idle',
      }),
    )
  })

  it('marks nothing when the suspend did not happen', async () => {
    vi.mocked(suspendPty).mockResolvedValueOnce(false)

    suspendIdleAgents()
    await Promise.resolve()
    await Promise.resolve()

    expect(useTerminalsStore.getState().byPtyId['a-pty']?.parked).toBe(false)
  })

  it('does nothing while the setting is off', () => {
    useProjectsStore.setState((state) => ({
      preferences: { ...state.preferences, idleAgentSuspendMinutes: 0 },
    }))

    expect(suspendIdleAgents()).toEqual([])
    expect(suspendIdleAgents({ underPressure: true })).toEqual([])
    expect(suspendPty).not.toHaveBeenCalled()
  })

  it('under memory pressure takes agents quiet for the shortest limit', () => {
    expect(suspendIdleAgents({ underPressure: true })).toEqual(['a-pty', 'b-pty', 'c-pty'])
  })
})
