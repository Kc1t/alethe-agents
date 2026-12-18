import { describe, expect, it } from 'vitest'

import type { MessageKey } from '../i18n'
import type { McpServerInput } from '../tauri/mcp'
import type {
  McpAgent,
  McpAgentSnapshot,
  McpCapability,
  McpServerRecord,
  McpSourceState,
  McpTransport,
} from '../types'
import {
  backendErrorText,
  countServers,
  groupServersByName,
  isAgentReadable,
  isAgentWritable,
  matchesQuery,
  mcpProbeErrorKey,
  parsePastedServer,
  skillErrorText,
  transportSummary,
  unsupportedFor,
} from './mcp'

const stdio: McpTransport = {
  kind: 'stdio',
  command: 'node',
  args: ['C:/x/server.js'],
  cwd: null,
}

function record(agent: McpAgent, name: string, enabled = true): McpServerRecord {
  return {
    server: {
      name,
      transport: stdio,
      env: {},
      enabled,
      timeouts: { startupSecs: null, toolSecs: null },
      bearerTokenEnvVar: null,
    },
    agent,
    scope: 'global',
    sourceKind: 'user',
    sourcePath: `C:/${agent}/config`,
    managedByImport: null,
    managedByAlethe: false,
  }
}

function source(agent: McpAgent, overrides: Partial<McpSourceState> = {}): McpSourceState {
  return {
    kind: 'user',
    path: `C:/${agent}/config`,
    exists: true,
    writable: true,
    parseError: null,
    mtimeMs: 1,
    ...overrides,
  }
}

function snapshot(
  agent: McpAgent,
  servers: McpServerRecord[],
  overrides: Partial<McpAgentSnapshot> = {},
): McpAgentSnapshot {
  return {
    agent,
    scope: 'global',
    sources: [source(agent)],
    servers,
    installed: true,
    ...overrides,
  }
}

describe('groupServersByName', () => {
  it('merges the same server across agents and reports the gaps', () => {
    const groups = groupServersByName([
      snapshot('claude', [record('claude', 'figma')]),
      snapshot('codex', [record('codex', 'figma'), record('codex', 'swarm')]),
      snapshot('opencode', []),
      snapshot('antigravity', []),
    ])

    expect(groups.map((group) => group.name)).toEqual(['figma', 'swarm'])
    const figma = groups[0]
    expect(figma.agents).toEqual(['claude', 'codex'])
    expect(figma.missingAgents).toEqual(['opencode', 'antigravity'])
  })

  it('does not report a gap for an agent whose config could not be read', () => {
    const groups = groupServersByName([
      snapshot('claude', [record('claude', 'figma')]),
      snapshot('codex', [], {
        sources: [source('codex', { parseError: 'unparsable:toml line 4' })],
      }),
      snapshot('opencode', [], { sources: [] }),
      snapshot('antigravity', []),
    ])

    expect(groups[0].missingAgents).toEqual(['antigravity'])
  })

  it('treats an agent whose config file simply does not exist as a real gap', () => {
    const groups = groupServersByName([
      snapshot('claude', [record('claude', 'figma')]),
      snapshot('codex', [], { sources: [source('codex', { exists: false })] }),
    ])

    expect(groups[0].missingAgents).toEqual(['codex'])
  })

  it('does not report a gap for an agent that is not installed', () => {
    const groups = groupServersByName([
      snapshot('claude', [record('claude', 'figma')]),
      snapshot('codex', [], { sources: [source('codex', { exists: false })], installed: false }),
      snapshot('cursor', []),
    ])

    expect(groups[0].missingAgents).toEqual(['cursor'])
  })

  it('never reports a gap for a server Alethe manages itself', () => {
    const managed = { ...record('codex', 'graphify'), managedByAlethe: true }
    const groups = groupServersByName([snapshot('codex', [managed]), snapshot('claude', [])])

    expect(groups[0].managed).toBe(true)
    expect(groups[0].missingAgents).toEqual([])
  })

  it('does not offer Codex as a gap for an SSE server', () => {
    const sse = record('claude', 'legacy')
    sse.server.transport = { kind: 'sse', url: 'https://mcp.example.com/sse', headers: {} }
    const groups = groupServersByName([
      snapshot('claude', [sse]),
      snapshot('codex', []),
      snapshot('cursor', []),
    ])

    expect(groups[0].missingAgents).toEqual(['cursor'])
  })

  it('flags a group where any agent has the server disabled', () => {
    const groups = groupServersByName([
      snapshot('claude', [record('claude', 'figma')]),
      snapshot('codex', [record('codex', 'figma', false)]),
    ])
    expect(groups[0].hasDisabled).toBe(true)
  })

  it('returns nothing when no agent has a server', () => {
    expect(groupServersByName([snapshot('claude', [])])).toEqual([])
    expect(countServers([snapshot('claude', [])])).toBe(0)
  })
})

describe('transportSummary', () => {
  it('joins command and args for stdio', () => {
    expect(transportSummary(stdio)).toBe('node C:/x/server.js')
  })

  it('uses the url for remote transports', () => {
    expect(transportSummary({ kind: 'http', url: 'https://mcp.figma.com/mcp', headers: {} })).toBe(
      'https://mcp.figma.com/mcp',
    )
  })
})

describe('parsePastedServer', () => {
  it('reads the mcpServers wrapper people copy out of the docs', () => {
    const result = parsePastedServer(
      '{"mcpServers":{"playwright":{"command":"npx","args":["@playwright/mcp@latest"]}}}',
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.servers).toHaveLength(1)
    expect(result.servers[0].name).toBe('playwright')
    expect(result.servers[0].transport).toEqual({
      kind: 'stdio',
      command: 'npx',
      args: ['@playwright/mcp@latest'],
      cwd: null,
    })
  })

  it('reads an OpenCode block, splitting the packed command and its interpolation', () => {
    const result = parsePastedServer(
      '{"mcp":{"swarm":{"type":"local","command":["node","a.js"],"environment":{"Q":"{env:Q}","M":"prod"}}}}',
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.servers[0].transport).toEqual({
      kind: 'stdio',
      command: 'node',
      args: ['a.js'],
      cwd: null,
    })
    expect(result.servers[0].env).toEqual([
      { key: 'Q', passthroughFrom: 'Q' },
      { key: 'M', value: 'prod' },
    ])
  })

  it('reads a remote entry', () => {
    const result = parsePastedServer('{"figma":{"type":"http","url":"https://mcp.figma.com/mcp"}}')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.servers[0].transport).toEqual({
      kind: 'http',
      url: 'https://mcp.figma.com/mcp',
      headers: [],
    })
  })

  it('accepts a bare server object once a name is supplied', () => {
    expect(parsePastedServer('{"command":"npx"}')).toEqual({
      ok: false,
      error: 'mcp.pasteNeedsName',
    })
    const named = parsePastedServer('{"command":"npx"}', ' probe ')
    expect(named.ok).toBe(true)
    if (!named.ok) return
    expect(named.servers[0].name).toBe('probe')
  })

  it('rejects empty, invalid and serverless input with distinct errors', () => {
    expect(parsePastedServer('   ')).toEqual({ ok: false, error: 'mcp.pasteEmpty' })
    expect(parsePastedServer('not json')).toEqual({ ok: false, error: 'mcp.pasteInvalidJson' })
    expect(parsePastedServer('[1,2]')).toEqual({ ok: false, error: 'mcp.pasteInvalidJson' })
    expect(parsePastedServer('{"mcpServers":{}}')).toEqual({
      ok: false,
      error: 'mcp.pasteNoServer',
    })
  })

  it('carries Codex timeouts through', () => {
    const result = parsePastedServer(
      '{"a":{"command":"node","startup_timeout_sec":30,"tool_timeout_sec":120}}',
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.servers[0].timeouts).toEqual({ startupSecs: 30, toolSecs: 120 })
  })
})

describe('unsupportedFor', () => {
  const claude: McpCapability = {
    agent: 'claude',
    projectScope: true,
    enabledFlag: false,
    envPassthrough: false,
    timeouts: false,
    headers: true,
    remote: true,
  }
  const codex: McpCapability = { ...claude, agent: 'codex', envPassthrough: true, timeouts: true }

  const server: McpServerInput = {
    name: 'a',
    transport: { kind: 'stdio', command: 'node', args: [], cwd: null },
    env: [{ key: 'TOKEN', passthroughFrom: 'TOKEN' }],
    timeouts: { startupSecs: 30, toolSecs: null },
  }

  it('flags what the target agent cannot express', () => {
    expect(unsupportedFor(claude, server)).toEqual(['env.TOKEN', 'timeouts'])
  })

  it('stays quiet when the agent can express everything', () => {
    expect(unsupportedFor(codex, server)).toEqual([])
  })

  it('returns nothing for an unknown capability rather than guessing', () => {
    expect(unsupportedFor(undefined, server)).toEqual([])
  })

  it('refuses SSE servers for Codex, which only speaks streamable HTTP', () => {
    const sse: McpServerInput = {
      name: 'legacy',
      transport: { kind: 'sse', url: 'https://mcp.example.com/sse' },
    }
    expect(unsupportedFor(codex, sse)).toEqual(['transport.sse'])
    expect(
      unsupportedFor(codex, { ...sse, transport: { kind: 'http', url: 'https://x' } }),
    ).toEqual([])
  })
})

describe('matchesQuery', () => {
  const groups = groupServersByName([snapshot('codex', [record('codex', 'figma')])])

  it('matches on the server name', () => {
    expect(matchesQuery(groups[0], 'FIG')).toBe(true)
  })

  it('matches on the transport summary', () => {
    expect(matchesQuery(groups[0], 'server.js')).toBe(true)
  })

  it('accepts everything for an empty query', () => {
    expect(matchesQuery(groups[0], '   ')).toBe(true)
  })

  it('rejects a non-match', () => {
    expect(matchesQuery(groups[0], 'sentry')).toBe(false)
  })
})

describe('agent readiness', () => {
  it('needs an install and a parsed config to be readable', () => {
    expect(isAgentReadable(snapshot('codex', []))).toBe(true)
    expect(isAgentReadable(snapshot('codex', [], { installed: false }))).toBe(false)
    expect(isAgentReadable(snapshot('codex', [], { sources: [] }))).toBe(false)
  })

  it('needs an install and a writable source to be a write target', () => {
    expect(isAgentWritable(snapshot('codex', []))).toBe(true)
    expect(isAgentWritable(snapshot('codex', [], { installed: false }))).toBe(false)
    expect(
      isAgentWritable(snapshot('codex', [], { sources: [source('codex', { writable: false })] })),
    ).toBe(false)
  })
})

describe('backend error text', () => {
  const t = (key: MessageKey, params?: Record<string, string | number>) =>
    params ? `${key} ${JSON.stringify(params)}` : key

  it('keeps the OS detail of a failed write', () => {
    expect(backendErrorText('write_failed:Access is denied. (os error 5)', t)).toBe(
      'mcp.errWriteDetail {"detail":"Access is denied. (os error 5)"}',
    )
    expect(backendErrorText(new Error('remove_failed:in use'), t)).toBe(
      'mcp.errRemoveDetail {"detail":"in use"}',
    )
  })

  it('maps skill sentinels to skill messages', () => {
    expect(skillErrorText('not_found', t)).toBe('skills.errNotFound')
    expect(skillErrorText('bundled_skill', t)).toBe('skills.errBundled')
    expect(skillErrorText('managed_path_conflict:C:/x/SKILL.md', t)).toBe(
      'skills.errConflict {"path":"C:/x/SKILL.md"}',
    )
  })

  it('falls back to the MCP sentinel table', () => {
    expect(backendErrorText('alethe_managed', t)).toBe('mcp.errAletheManaged')
    expect(backendErrorText('mcp_scan:JoinError', t)).toBe('mcp.errGeneric')
  })

  it('names the health probe failure instead of a config write', () => {
    expect(mcpProbeErrorKey('cli_not_found')).toBe('mcp.errCliNotFound')
    expect(mcpProbeErrorKey('cli_timeout')).toBe('mcp.errCliTimeout')
    expect(mcpProbeErrorKey('cli_failed')).toBe('mcp.errCliFailed')
  })
})
