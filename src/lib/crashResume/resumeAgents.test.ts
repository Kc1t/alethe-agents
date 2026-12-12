import { describe, expect, it, vi } from 'vitest'

import type { AgentInput } from '../agentInputRegistry'
import {
  AGENT_READY_QUIET_MS,
  AGENT_READY_TIMEOUT_MS,
  resumeAgents,
  type ResumeIo,
} from './resumeAgents'
import type { WorkingAgentRef } from './workingAgents'

const ref = (tabId: string): WorkingAgentRef => ({
  projectId: 'p',
  terminalId: `t-${tabId}`,
  tabId,
})

function fakeIo(overrides: Partial<ResumeIo> = {}) {
  let clock = 0
  const submitted: { ptyId: string; text: string }[] = []
  const input = (ptyId: string): AgentInput => ({
    submit: async (text) => {
      submitted.push({ ptyId, text })
    },
    interrupt: async () => {},
    readScreen: () => '',
  })
  const io: ResumeIo = {
    focus: vi.fn(),
    exists: () => true,
    ptyIdOf: (target) => `pty-${target.tabId}`,
    inputFor: (ptyId) => input(ptyId),
    lastIoAt: () => undefined,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms
    },
    ...overrides,
  }
  return { io, submitted, advance: (ms: number) => (clock += ms), time: () => clock }
}

describe('resumeAgents', () => {
  it('focuses each interrupted agent in turn and submits the resume message to its new PTY', async () => {
    const { io, submitted } = fakeIo()
    const outcome = await resumeAgents([ref('a'), ref('b')], 'Continue', io)
    expect(io.focus).toHaveBeenNthCalledWith(1, ref('a'))
    expect(io.focus).toHaveBeenNthCalledWith(2, ref('b'))
    expect(submitted).toEqual([
      { ptyId: 'pty-a', text: 'Continue' },
      { ptyId: 'pty-b', text: 'Continue' },
    ])
    expect(outcome).toEqual({ sent: 2, failed: 0 })
  })

  it('waits until the resumed agent has been quiet before typing', async () => {
    const state = fakeIo()
    let lastIo = 0
    const io: ResumeIo = {
      ...state.io,
      lastIoAt: () => lastIo,
      sleep: async (ms) => {
        state.io.sleep(ms)
        if (state.time() < 1_000) lastIo = state.time()
      },
    }
    await resumeAgents([ref('a')], 'Continue', io)
    expect(state.submitted).toHaveLength(1)
    expect(state.time()).toBeGreaterThanOrEqual(1_000 + AGENT_READY_QUIET_MS - 250)
  })

  it('counts an agent whose terminal never mounts as failed and still resumes the rest', async () => {
    const { io, submitted, time } = fakeIo({
      inputFor: (ptyId) =>
        ptyId === 'pty-a'
          ? null
          : { submit: async () => {}, interrupt: async () => {}, readScreen: () => '' },
    })
    const outcome = await resumeAgents([ref('a'), ref('b')], 'Continue', io)
    expect(outcome).toEqual({ sent: 1, failed: 1 })
    expect(submitted).toEqual([])
    expect(time()).toBeGreaterThanOrEqual(AGENT_READY_TIMEOUT_MS)
  })

  it('counts an agent whose tab was closed as failed without focusing it', async () => {
    const { io } = fakeIo({ exists: (target) => target.tabId !== 'gone' })
    const outcome = await resumeAgents([ref('gone')], 'Continue', io)
    expect(outcome).toEqual({ sent: 0, failed: 1 })
    expect(io.focus).not.toHaveBeenCalled()
  })

  it('reports each agent as sending, then sent or failed, in order', async () => {
    const { io } = fakeIo({ exists: (target) => target.tabId !== 'gone' })
    const progress: [string, string][] = []
    await resumeAgents([ref('a'), ref('gone')], 'Continue', io, (target, status) =>
      progress.push([target.tabId, status]),
    )
    expect(progress).toEqual([
      ['a', 'sending'],
      ['a', 'sent'],
      ['gone', 'failed'],
    ])
  })

  it('counts a refused submit as failed', async () => {
    const { io } = fakeIo({
      inputFor: () => ({
        submit: async () => {
          throw new Error('prompt_open')
        },
        interrupt: async () => {},
        readScreen: () => '',
      }),
    })
    expect(await resumeAgents([ref('a')], 'Continue', io)).toEqual({ sent: 0, failed: 1 })
  })
})
