import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('../platform/notifications', () => ({ notifyAgentDone: vi.fn(async () => {}) }))
vi.mock('./agentProviders', () => ({ agentLabel: (agent: string) => agent }))
import { notifyAgentDone } from '../platform/notifications'
import {
  acquireAgentCompletionMonitor,
  AgentCompletionMonitor,
  recordAgentInput,
} from './agentCompletionMonitor'
afterEach(() => {
  vi.useRealTimers()
  vi.mocked(notifyAgentDone).mockClear()
})

describe('plugin prompt completion monitoring', () => {
  it('arms an explicitly submitted prompt without interpreting bracketed-paste bytes as keyboard input', async () => {
    vi.useFakeTimers()
    const onStatusChange = vi.fn()
    const onComplete = vi.fn()
    const monitor = new AgentCompletionMonitor({
      ptyId: 'pty-monitor',
      agent: 'opencode',
      onStatusChange,
      onComplete,
      notifyOnComplete: false,
    })
    try {
      monitor.armForSubmit('hello')
      expect(onStatusChange).toHaveBeenCalledWith('working')
      await vi.advanceTimersByTimeAsync(500)
      monitor.handleOutput('Completed the requested implementation.')
      await vi.advanceTimersByTimeAsync(4500)
      expect(onStatusChange).toHaveBeenLastCalledWith('waiting')
      expect(onComplete).toHaveBeenCalledOnce()
    } finally {
      monitor.dispose()
    }
  })

  it('does not arm empty submissions or a disposed monitor', () => {
    const onStatusChange = vi.fn()
    const monitor = new AgentCompletionMonitor({
      ptyId: 'pty-monitor',
      agent: 'codex',
      onStatusChange,
    })
    monitor.armForSubmit('   ')
    monitor.dispose()
    monitor.armForSubmit('hello')
    expect(onStatusChange).not.toHaveBeenCalled()
  })
})

describe('shared completion monitor', () => {
  it('gives the pane and the tracker one monitor that both hear, notifying once', async () => {
    vi.useFakeTimers()
    const paneStatus = vi.fn()
    const paneComplete = vi.fn()
    const trackerStatus = vi.fn()
    const pane = acquireAgentCompletionMonitor({
      ptyId: 'pty-shared',
      agent: 'claude',
      onStatusChange: paneStatus,
      onComplete: paneComplete,
    })
    const tracker = acquireAgentCompletionMonitor({
      ptyId: 'pty-shared',
      agent: 'claude',
      notifyOnComplete: false,
      onStatusChange: trackerStatus,
    })
    try {
      recordAgentInput('pty-shared', 'fix the bug\r')
      expect(paneStatus).toHaveBeenCalledWith('working')
      expect(trackerStatus).toHaveBeenCalledWith('working')

      await vi.advanceTimersByTimeAsync(500)
      const chunk = 'Looking at the failing test now.'
      pane.handleOutput(chunk)
      tracker.handleOutput(chunk)
      await vi.advanceTimersByTimeAsync(4500)

      expect(paneStatus).toHaveBeenLastCalledWith('waiting')
      expect(trackerStatus).toHaveBeenLastCalledWith('waiting')
      expect(paneComplete).toHaveBeenCalledOnce()
      expect(notifyAgentDone).toHaveBeenCalledOnce()
    } finally {
      pane.dispose()
      tracker.dispose()
    }
  })

  it('scans output from one holder only, and hands that role on when it leaves', async () => {
    vi.useFakeTimers()
    const firstStatus = vi.fn()
    const secondStatus = vi.fn()
    const first = acquireAgentCompletionMonitor({
      ptyId: 'pty-feed',
      agent: 'codex',
      notifyOnComplete: false,
      onStatusChange: firstStatus,
    })
    const second = acquireAgentCompletionMonitor({
      ptyId: 'pty-feed',
      agent: 'codex',
      notifyOnComplete: false,
      onStatusChange: secondStatus,
    })
    try {
      second.armForSubmit('hello')
      await vi.advanceTimersByTimeAsync(500)
      second.handleOutput('Output only the second holder heard.')
      await vi.advanceTimersByTimeAsync(10_000)
      // Still armed: the second holder's copy of the chunk was not scanned.
      expect(firstStatus).not.toHaveBeenCalledWith('waiting')
      expect(secondStatus).not.toHaveBeenCalledWith('waiting')

      first.dispose()
      second.handleOutput('Now the second holder feeds the monitor.')
      await vi.advanceTimersByTimeAsync(4500)
      expect(secondStatus).toHaveBeenLastCalledWith('waiting')
      expect(firstStatus).not.toHaveBeenCalledWith('waiting')
    } finally {
      first.dispose()
      second.dispose()
    }
  })

  it('keeps a single completion timer while output streams', async () => {
    vi.useFakeTimers()
    const onComplete = vi.fn()
    const lease = acquireAgentCompletionMonitor({
      ptyId: 'pty-stream',
      agent: 'claude',
      notifyOnComplete: false,
      onComplete,
    })
    try {
      lease.armForSubmit('go')
      await vi.advanceTimersByTimeAsync(500)
      for (let i = 0; i < 40; i += 1) {
        lease.handleOutput(`line ${i} of a long streamed answer`)
        await vi.advanceTimersByTimeAsync(100)
        expect(vi.getTimerCount()).toBe(1)
      }
      expect(onComplete).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(4500)
      expect(onComplete).toHaveBeenCalledOnce()
    } finally {
      lease.dispose()
    }
  })

  it('drops the monitor once its last holder leaves', () => {
    const status = vi.fn()
    const lease = acquireAgentCompletionMonitor({
      ptyId: 'pty-gone',
      agent: 'claude',
      onStatusChange: status,
    })
    lease.dispose()
    recordAgentInput('pty-gone', 'hello\r')
    expect(status).not.toHaveBeenCalled()
  })
})
