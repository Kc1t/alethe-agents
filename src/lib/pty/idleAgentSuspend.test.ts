import { describe, expect, it } from 'vitest'

import {
  IDLE_SUSPEND_SPAWN_GRACE_MS,
  type IdleSuspendCandidate,
  normalizeIdleAgentSuspendMinutes,
  pickIdleAgentsToSuspend,
} from './idleAgentSuspend'

const NOW = 10_000_000
const MINUTE = 60_000

function idleClaude(overrides: Partial<IdleSuspendCandidate> = {}): IdleSuspendCandidate {
  return {
    ptyId: 'pty-1',
    agentType: 'claude',
    sessionId: 'aaa-1',
    visible: false,
    plannerBusy: false,
    awaitingChoice: false,
    status: 'waiting',
    alive: true,
    parked: false,
    spawnedAt: NOW - 60 * MINUTE,
    lastIoAt: NOW - 20 * MINUTE,
    ...overrides,
  }
}

describe('pickIdleAgentsToSuspend', () => {
  it('suspends a resumable agent that has been quiet longer than the limit', () => {
    expect(pickIdleAgentsToSuspend([idleClaude()], NOW, 15)).toEqual(['pty-1'])
  })

  it('suspends nothing while the setting is off', () => {
    expect(pickIdleAgentsToSuspend([idleClaude()], NOW, 0)).toEqual([])
  })

  it.each<[string, Partial<IdleSuspendCandidate>]>([
    ['printed output within the limit', { lastIoAt: NOW - 10 * MINUTE }],
    ['is on screen', { visible: true }],
    ['waits on a permission prompt', { awaitingChoice: true }],
    ['is working', { status: 'working' }],
    ['is a planner whose workers still run', { plannerBusy: true }],
    ['has no conversation to resume', { sessionId: undefined }],
    ['is a shell', { agentType: 'shell' }],
    ['is an agent that cannot resume a conversation', { agentType: 'gemini' }],
    ['already exited', { alive: false }],
    ['is already parked', { parked: true }],
    [
      'was spawned moments ago',
      { spawnedAt: NOW - IDLE_SUSPEND_SPAWN_GRACE_MS + 1, lastIoAt: undefined },
    ],
  ])('keeps an agent that %s', (_reason, overrides) => {
    expect(pickIdleAgentsToSuspend([idleClaude(overrides)], NOW, 15)).toEqual([])
  })

  it('counts from the spawn when the terminal never printed', () => {
    const quiet = idleClaude({ lastIoAt: undefined, spawnedAt: NOW - 16 * MINUTE })
    expect(pickIdleAgentsToSuspend([quiet], NOW, 15)).toEqual(['pty-1'])
  })

  it.each<[unknown, number]>([
    [undefined, 0],
    ['15', 0],
    [-5, 0],
    [0, 0],
    [3, 5],
    [17, 15],
    [999, 240],
  ])('saves %j minutes as %d', (saved, expected) => {
    expect(normalizeIdleAgentSuspendMinutes(saved)).toBe(expected)
  })

  it('suspends Codex tabs the same way', () => {
    expect(pickIdleAgentsToSuspend([idleClaude({ agentType: 'codex' })], NOW, 15)).toEqual([
      'pty-1',
    ])
  })
})
