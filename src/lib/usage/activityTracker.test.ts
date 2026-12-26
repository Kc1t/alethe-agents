import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { ptyAwaitingChoice } from '../pty/ptyChoicePrompt'
import { ptyLastIoAt, resetPtyIo } from '../pty/ptyIoClock'
import { makeProject } from '../sync/testing'
import { listenPtyActivity, listenPtyData } from '../tauri'
import type { Terminal } from '../types'
import { startActivityTracker } from './activityTracker'

type ChunkHandler = (chunk: string) => void

const handlers = new Map<string, ChunkHandler>()

vi.mock('../tauri', () => ({
  listenPtyData: vi.fn(async (id: string, handler: ChunkHandler) => {
    handlers.set(`data:${id}`, handler)
    return () => handlers.delete(`data:${id}`)
  }),
  listenPtyActivity: vi.fn(async (id: string, handler: ChunkHandler) => {
    handlers.set(`activity:${id}`, handler)
    return () => handlers.delete(`activity:${id}`)
  }),
  listenOpenCodeBridgeStatus: vi.fn(async () => () => undefined),
  recordActivitySamples: vi.fn(async () => undefined),
}))

const agentPane = {
  id: 'a',
  name: 'a',
  cwd: 'C:/repo',
  tabs: [{ id: 'a-tab', type: 'claude', name: 'a', cwd: 'C:/repo', ptyId: 'a-pty' }],
  activeTabId: 'a-tab',
  disabled: false,
  laneVisible: true,
} as Terminal

describe('activity tracker', () => {
  let stop: () => void = () => undefined

  beforeEach(async () => {
    handlers.clear()
    useTerminalsStore.getState().reset()
    useProjectsStore.setState({ projects: [makeProject({ id: 'p', terminals: [agentPane] })] })
    useTerminalsStore.getState().registerPty('a-pty')
    resetPtyIo('a-pty', 1)
    stop = startActivityTracker()
    await vi.waitFor(() => expect(handlers.has('activity:a-pty')).toBe(true))
  })

  afterEach(() => {
    stop()
    vi.mocked(listenPtyData).mockClear()
    vi.mocked(listenPtyActivity).mockClear()
  })

  it('moves the idle clock on output from a pane that is not mounted', () => {
    handlers.get('activity:a-pty')?.('Thinking…')

    expect(ptyLastIoAt('a-pty')).toBeGreaterThan(1)
  })

  it('notices when the agent stops on a permission prompt', () => {
    handlers.get('data:a-pty')?.('Do you want to proceed?\r\n❯ 1. Yes\r\n  2. No\r\n')

    expect(ptyAwaitingChoice('a-pty')).toBe(true)
  })
})
