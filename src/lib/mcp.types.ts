import type { BuiltinAgentType } from './types'

export type McpScope = 'global' | 'project'

export type McpAgent = Extract<
  BuiltinAgentType,
  'claude' | 'codex' | 'cursor' | 'opencode' | 'antigravity' | 'kimi'
>

export const MCP_AGENTS: McpAgent[] = [
  'claude',
  'codex',
  'cursor',
  'opencode',
  'antigravity',
  'kimi',
]

/**
 * Agents whose CLI can report how each configured server is actually doing. The others only have
 * their config file read back, so the panel has no live status to offer for them.
 */
export const MCP_HEALTH_AGENTS: McpAgent[] = ['claude', 'codex', 'opencode']

/** Literal values never leave Rust: `preview` is masked, use mcpRevealEnv for the real one. */
export type McpEnvEntry = {
  literal: { preview: string; empty: boolean } | null
  passthroughFrom: string | null
}

export type McpTransport =
  | { kind: 'stdio'; command: string; args: string[]; cwd: string | null }
  | { kind: 'http'; url: string; headers: Record<string, McpEnvEntry> }
  | { kind: 'sse'; url: string; headers: Record<string, McpEnvEntry> }

export type McpTimeouts = {
  startupSecs: number | null
  toolSecs: number | null
}

export type McpServer = {
  name: string
  transport: McpTransport
  env: Record<string, McpEnvEntry>
  enabled: boolean
  timeouts: McpTimeouts
  bearerTokenEnvVar: string | null
}

/**
 * `local` is Claude's default `claude mcp add` target: the servers it keeps inside
 * `~/.claude.json` under `projects.<cwd>` rather than in the repo's `.mcp.json`.
 */
export type McpSourceKind = 'user' | 'local' | 'project'

export type McpSourceState = {
  kind: McpSourceKind
  path: string
  exists: boolean
  writable: boolean
  parseError: string | null
  mtimeMs: number
}

export type McpServerRecord = {
  server: McpServer
  agent: McpAgent
  scope: McpScope
  sourceKind: McpSourceKind
  sourcePath: string
  managedByImport: string | null
  managedByAlethe: boolean
}

export type McpAgentSnapshot = {
  agent: McpAgent
  scope: McpScope
  sources: McpSourceState[]
  servers: McpServerRecord[]
  installed: boolean
}

export type ToolingEnvKey = {
  key: string
  passthroughFrom: string | null
}

export type ToolingMcpTransport =
  | { kind: 'stdio'; command: string; args: string[]; cwd: string | null }
  | { kind: 'http'; url: string; headers: ToolingEnvKey[] }
  | { kind: 'sse'; url: string; headers: ToolingEnvKey[] }

export type ToolingMcpServer = {
  agent: McpAgent
  sourceKind: McpSourceKind
  name: string
  transport: ToolingMcpTransport
  env: ToolingEnvKey[]
  enabled: boolean
  timeouts: McpTimeouts
  bearerTokenEnvVar: string | null
}

export type ToolingSkill = {
  agent: string
  name: string
  bundled: boolean
}

export type ToolingManifest = {
  capturedAt: number
  mcpServers: ToolingMcpServer[]
  skills: ToolingSkill[]
}

export type McpCapability = {
  agent: McpAgent
  projectScope: boolean
  enabledFlag: boolean
  envPassthrough: boolean
  timeouts: boolean
  headers: boolean
  remote: boolean
}
