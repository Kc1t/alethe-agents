import { describe, expect, it } from 'vitest'

import type { Project, Terminal } from '../types'
import { isTerminalUsageFresh, TERMINAL_USAGE_REFRESH_MS } from './terminalUsage'

const NOW = 1_000_000

function terminal(id: string, lastUsedAt: number | undefined, tabUsedAt = lastUsedAt): Terminal {
  return {
    id,
    name: id,
    cwd: '/tmp',
    activeTabId: `${id}-tab`,
    disabled: false,
    laneVisible: null,
    lastUsedAt,
    tabs: [
      {
        id: `${id}-tab`,
        type: 'claude',
        name: id,
        cwd: '/tmp',
        lastUsedAt: tabUsedAt,
        ptyId: null,
      },
    ],
  }
}

function project(id: string, terminals: Terminal[]): Project {
  return {
    id,
    name: id,
    groupId: null,
    terminals,
    layoutMode: 'grid',
    collapsed: false,
    createdAt: 0,
  }
}

describe('isTerminalUsageFresh', () => {
  it('is fresh when the terminal was just touched and is still the most recent one', () => {
    const projects = [
      project('p1', [terminal('a', NOW - 1_000), terminal('b', NOW - 5_000)]),
      project('p2', [terminal('c', NOW - 2_000)]),
    ]
    expect(isTerminalUsageFresh(projects, 'a', NOW)).toBe(true)
  })

  it('is stale once the refresh window has passed', () => {
    const projects = [project('p1', [terminal('a', NOW - TERMINAL_USAGE_REFRESH_MS)])]
    expect(isTerminalUsageFresh(projects, 'a', NOW)).toBe(false)
  })

  it('is stale when another terminal, in any project, was used since', () => {
    const projects = [
      project('p1', [terminal('a', NOW - 2_000)]),
      project('p2', [terminal('c', NOW - 1_000)]),
    ]
    expect(isTerminalUsageFresh(projects, 'a', NOW)).toBe(false)
  })

  it('is stale when the active sub-tab lags behind the terminal', () => {
    const projects = [project('p1', [terminal('a', NOW - 1_000, NOW - 40_000)])]
    expect(isTerminalUsageFresh(projects, 'a', NOW)).toBe(false)
  })

  it('is stale for a terminal that was never touched or does not exist', () => {
    const projects = [project('p1', [terminal('a', undefined)])]
    expect(isTerminalUsageFresh(projects, 'a', NOW)).toBe(false)
    expect(isTerminalUsageFresh(projects, 'missing', NOW)).toBe(false)
  })
})
