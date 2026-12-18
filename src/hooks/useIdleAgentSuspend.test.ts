import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
    useUiStore.setState({ focusedTerminalId: null, activeTerminal: null })
    useProjectsStore.setState((state) => ({
      projects: [
        makeProject({ id: 'p', terminals: [agentPane('a'), agentPane('b'), agentPane('c')] }),
      ],
      preferences: { ...state.preferences, idleAgentSuspendMinutes: 15 },
    }))
    quietFor('a-pty', 20)
    quietFor('b-pty', 20)
    quietFor('c-pty', 5)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('suspends the quiet agents and leaves the focused and recent ones running', () => {
    useUiStore.setState({ focusedTerminalId: 'b' })

    expect(suspendIdleAgents()).toEqual(['a-pty'])
    expect(suspendPty).toHaveBeenCalledWith('a-pty')
    expect(suspendPty).toHaveBeenCalledTimes(1)
  })

  it('leaves a planner running while one of its workers is queued or running', () => {
    useOrchestratorFeedStore.setState({
      snapshot: { jobs: [{ plannerId: 'a-pty', status: 'running' }] } as OrchestratorSnapshot,
    })

    expect(suspendIdleAgents()).toEqual(['b-pty'])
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
