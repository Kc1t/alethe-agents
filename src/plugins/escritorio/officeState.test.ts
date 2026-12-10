import { describe, expect, it } from 'vitest'

import type { TerminalSession } from '../../lib/plugins/types'
import {
  alertsOf,
  buildSeats,
  CELEBRATE_MS,
  countersOf,
  EMPTY_SIGNALS,
  GHOST_TTL_MS,
  moodOf,
  SLEEP_AFTER_MS,
  TYPING_WINDOW_MS,
} from './officeState'

const NOW = 1_000_000

function session(overrides: Partial<TerminalSession> = {}): TerminalSession {
  return {
    id: 'session-1',
    terminalId: 'terminal-1',
    projectId: 'project-1',
    projectName: 'Portfolio',
    name: 'Claude',
    tabName: 'Main',
    agent: 'claude',
    agentLabel: 'Claude Code',
    shell: false,
    status: 'waiting',
    cwd: '/repo',
    tabActive: true,
    visible: true,
    agentSessionId: null,
    disabled: false,
    order: 0,
    startedAt: NOW - 10_000,
    ...overrides,
  }
}

describe('moodOf', () => {
  it('types while the agent works or output is still arriving', () => {
    expect(moodOf(session({ status: 'working' }), EMPTY_SIGNALS, NOW, NOW)).toBe('typing')
    const shell = session({ shell: true, agent: 'shell' })
    const signals = { ...EMPTY_SIGNALS, lastOutputAt: NOW - TYPING_WINDOW_MS + 100 }
    expect(moodOf(shell, signals, NOW, NOW)).toBe('typing')
  })

  it('asks when a choice menu or a permission hook is open, even mid-turn', () => {
    const working = session({ status: 'working' })
    expect(moodOf(working, { ...EMPTY_SIGNALS, promptOpen: true }, NOW, NOW)).toBe('question')
    expect(moodOf(working, { ...EMPTY_SIGNALS, permissionPending: true }, NOW, NOW)).toBe(
      'question',
    )
  })

  it('celebrates right after a turn ends, then waits, then sleeps', () => {
    const done = { ...EMPTY_SIGNALS, completedAt: NOW - 1_000 }
    expect(moodOf(session(), done, NOW, NOW - 60_000)).toBe('celebrating')
    const later = NOW + CELEBRATE_MS
    expect(moodOf(session(), done, later, NOW - 60_000)).toBe('idle')
    expect(moodOf(session(), done, NOW + SLEEP_AFTER_MS, NOW - 60_000)).toBe('sleeping')
  })

  it('stays awake for a minute after the office opens, since earlier output was not seen', () => {
    const old = session({ startedAt: NOW - 3_600_000 })
    expect(moodOf(old, EMPTY_SIGNALS, NOW, NOW)).toBe('idle')
    expect(moodOf(old, EMPTY_SIGNALS, NOW + SLEEP_AFTER_MS, NOW)).toBe('sleeping')
  })

  it('maps offline to error and disabled to an empty desk', () => {
    expect(moodOf(session({ status: 'offline' }), EMPTY_SIGNALS, NOW, NOW)).toBe('error')
    expect(moodOf(session({ disabled: true }), EMPTY_SIGNALS, NOW, NOW)).toBe('off')
  })
})

describe('buildSeats', () => {
  it('keeps a failed process on the floor until its terminal restarts or it expires', () => {
    const failed = session({ id: 'session-2', terminalId: 'terminal-2', order: 1 })
    const ghosts = new Map([
      ['ghost:session-2', { session: failed, exit: { code: 1, reason: 'exited' }, at: NOW }],
    ])
    const seats = buildSeats([session()], new Map(), ghosts, NOW, NOW)
    expect(seats.map((seat) => [seat.key, seat.mood])).toEqual([
      ['session-1', 'idle'],
      ['ghost:session-2', 'error'],
    ])

    const restarted = session({ id: 'session-3', terminalId: 'terminal-2', order: 1 })
    expect(buildSeats([restarted], new Map(), ghosts, NOW, NOW)).toHaveLength(1)
    expect(buildSeats([], new Map(), ghosts, NOW + GHOST_TTL_MS + 1, NOW)).toHaveLength(0)
  })

  it('counts the workspace and raises alerts only for desks that need someone', () => {
    const sessions = [
      session({ status: 'working' }),
      session({ id: 'session-2', terminalId: 'terminal-2', shell: true, agent: 'shell', order: 1 }),
      session({ id: 'session-3', terminalId: 'terminal-3', status: 'offline', order: 2 }),
    ]
    const signals = new Map([['session-2', { ...EMPTY_SIGNALS, promptOpen: true }]])
    const seats = buildSeats(sessions, signals, new Map(), NOW, NOW)
    const snapshot = {
      projects: [{ id: 'project-1', name: 'Portfolio', path: '/repo' }],
      terminals: [],
      agents: [],
      focusedProjectId: null,
      focusedTerminalId: null,
    }
    expect(countersOf(seats, snapshot)).toMatchObject({
      projects: 1,
      agents: 2,
      shells: 1,
      working: 1,
      // a shell never asks: choice menus are an agent signal
      waiting: 0,
      errors: 1,
    })
    expect(alertsOf(seats).map((seat) => seat.key)).toEqual(['session-3'])
  })
})
