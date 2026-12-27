import { beforeEach, describe, expect, it, vi } from 'vitest'

const mcpSync = vi.hoisted(() => vi.fn())
vi.mock('../tauri/mcp', () => ({ mcpSync }))

import type { McpServerGroup } from '../mcp/mcp'
import type { SkillAgentSnapshot } from '../tauri/skills'
import type { McpAgent, McpAgentSnapshot } from '../types'
import { copyMcps, mcpShares, toolCounts } from './tools'

const group = (name: string, from: McpAgent, missingAgents: McpAgent[]) =>
  ({ name, records: [{ agent: from }], missingAgents }) as unknown as McpServerGroup

beforeEach(() => mcpSync.mockReset())

describe('toolCounts', () => {
  it('counts MCP servers and skills, without the one Alethe manages', () => {
    const snapshots = [
      { agent: 'claude', servers: [{ managedByAlethe: true }, { managedByAlethe: false }] },
      { agent: 'codex', servers: [] },
    ] as unknown as McpAgentSnapshot[]
    const skills = [
      { agent: 'claude', skills: [{}, {}] },
      { agent: 'gemini', skills: [{}] },
    ] as unknown as SkillAgentSnapshot[]
    expect(toolCounts(snapshots, skills)).toEqual({
      claude: { mcps: 1, skills: 2 },
      codex: { mcps: 0, skills: 0 },
      gemini: { mcps: 0, skills: 1 },
    })
  })
})

describe('mcpShares', () => {
  const groups = [
    group('github', 'claude', ['codex', 'cursor']),
    group('figma', 'claude', ['codex']),
    group('linear', 'codex', []),
  ]

  it('only fills the agents the person kept', () => {
    expect(mcpShares(groups, new Set(['claude', 'codex']))).toEqual([
      { name: 'github', from: 'claude', to: ['codex'] },
      { name: 'figma', from: 'claude', to: ['codex'] },
    ])
  })
})

describe('copyMcps', () => {
  it('goes on after a server that failed and reports each reason once', async () => {
    mcpSync
      .mockRejectedValueOnce(new Error('write_failed: a'))
      .mockResolvedValueOnce([{ status: 'failed', error: 'write_failed' }])
      .mockResolvedValueOnce([{ status: 'written', error: null }])
    const shares = ['a', 'b', 'c'].map((name) => ({
      name,
      from: 'claude' as const,
      to: ['codex' as const],
    }))
    expect(await copyMcps(shares)).toEqual({ written: 1, errors: ['mcp.errWrite'] })
    expect(mcpSync).toHaveBeenCalledTimes(3)
  })
})
