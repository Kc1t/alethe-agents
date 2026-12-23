/** Agent providers that ship with the app; their data lives in this file. */
export type BuiltinAgentType =
  | 'shell'
  | 'wsl'
  | 'claude'
  | 'codex'
  | 'copilot'
  | 'cursor'
  | 'opencode'
  | 'freebuff'
  | 'mimo'
  | 'antigravity'
  | 'kiro'
  | 'kimi'
  | 'grok'
  | 'codewhale'

/**
 * An agent type id. Open on purpose: plugins contribute agent providers at
 * runtime, so an unknown string here is a contributed provider, not a bug. Use
 * `isBuiltinAgentType` or the resolvers in `agentProviders.ts` before assuming
 * an id resolves.
 */
export type AgentType = BuiltinAgentType | (string & {})

/** Providers whose subscription usage Alethe can read. */
export type UsageProviderId =
  'claude' | 'codex' | 'antigravity' | 'kimi' | 'opencode' | 'openrouter'

export const AGENT_TYPE_LABELS: Record<BuiltinAgentType, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  copilot: 'GitHub Copilot',
  cursor: 'Cursor',
  antigravity: 'Antigravity',
  opencode: 'OpenCode',
  mimo: 'Mimo',
  freebuff: 'Freebuff',
  kiro: 'Kiro CLI',
  kimi: 'Kimi Code',
  grok: 'Grok Build',
  codewhale: 'Codewhale',
  shell: 'Shell',
  wsl: 'WSL',
}

export const ALL_AGENT_TYPES: BuiltinAgentType[] = [
  'claude',
  'codex',
  'copilot',
  'cursor',
  'antigravity',
  'opencode',
  'mimo',
  'freebuff',
  'kiro',
  'kimi',
  'grok',
  'codewhale',
  'shell',
  'wsl',
]

/** Types that open a plain shell — no agent CLI session semantics. */
export function isShellAgentType(agent: AgentType): boolean {
  return agent === 'shell' || agent === 'wsl'
}

/** Built-in CLI binary, when it differs from the agent id. */
const BUILTIN_CLI_COMMANDS: Partial<Record<BuiltinAgentType, string | null>> = {
  shell: null,
  wsl: 'wsl.exe',
  antigravity: 'agy',
  cursor: 'cursor-agent',
  kiro: 'kiro-cli',
}

/** Built-ins only. Use `resolveAgentCliCommand` to also reach contributed providers. */
export function agentCliCommand(agent: AgentType): string | undefined {
  if (!(agent in AGENT_TYPE_LABELS)) return undefined
  const mapped = BUILTIN_CLI_COMMANDS[agent as BuiltinAgentType]
  if (mapped === null) return undefined
  return mapped ?? agent
}

/** Where a custom agent icon comes from: a built-in preset, a local .ico asset, or a PNG link. */
export type CustomAgentIconSpec =
  | { kind: 'preset'; key: string }
  | { kind: 'file'; assetId: string }
  | { kind: 'url'; href: string }

/** User-defined custom agent stored in preferences. Never a built-in. */
export type CustomAgentDefinition = {
  /** Slug: ^[a-z0-9-]{2,32}$, unique, never a BuiltinAgentType. */
  id: string
  /** Display label shown everywhere the built-ins appear. */
  label: string
  /** CLI invocation as typed by the user: binary plus optional default args. */
  cliCommand: string
  /** Optional flag that skips permission prompts (e.g. --allow-all). */
  unrestrictedFlag?: string | null
  /** An `--agent-*` CSS custom property, including the leading dashes. */
  accentToken?: string
  /** Legacy icon preset key. Prefer `iconSpec`; kept so older files still render. */
  icon?: string
  /** Discriminated icon spec. Absent means the legacy `icon` preset key. */
  iconSpec?: CustomAgentIconSpec
}

/** Unrestricted-mode flag per agent (skip permissions / approvals). */
export const UNRESTRICTED_FLAG: Record<BuiltinAgentType, string | null> = {
  shell: null,
  wsl: null,
  claude: '--dangerously-skip-permissions',
  codex: '--dangerously-bypass-approvals-and-sandbox',
  copilot: '--allow-all',
  cursor: '--force',
  opencode: '--dangerously-skip-permissions',

  freebuff: null,
  mimo: null,
  antigravity: '--dangerously-skip-permissions',
  kiro: '--trust-all-tools',
  kimi: '--yolo',
  grok: '--yolo',
  // Codewhale Full Access is a TUI posture (Shift+Tab / /config), not a launch flag.
  codewhale: null,
}

export const PROVIDER_MODELS: Record<BuiltinAgentType, { id: string; label: string }[]> = {
  claude: [
    { id: 'claude-3-7-sonnet', label: 'Claude 3.7 Sonnet (Default)' },
    { id: 'claude-3-5-sonnet', label: 'Claude 3.5 Sonnet' },
    { id: 'claude-3-5-haiku', label: 'Claude 3.5 Haiku' },
    { id: 'claude-3-opus', label: 'Claude 3 Opus' },
  ],
  codex: [
    { id: 'gpt-4o', label: 'GPT-4o (Default)' },
    { id: 'o3-mini', label: 'o3-mini (Reasoning)' },
    { id: 'o1', label: 'o1 (Advanced)' },
    { id: 'gpt-4o-mini', label: 'GPT-4o mini' },
  ],
  copilot: [],
  // Cursor rotates its model list per account and answers `cursor-agent models`, so nothing is
  // hardcoded here — discovery fills the picker.
  cursor: [],
  opencode: [
    { id: 'deepseek/deepseek-r1', label: 'DeepSeek R1 (Reasoning)' },
    { id: 'deepseek/deepseek-chat', label: 'DeepSeek V3' },
    { id: 'qwen/qwen-2.5-coder-32b', label: 'Qwen 2.5 Coder 32B' },
    { id: 'meta-llama/llama-3.3-70b', label: 'Llama 3.3 70B' },
  ],
  antigravity: [
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Default)' },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    { id: 'claude-3.7-sonnet', label: 'Claude 3.7 Sonnet' },
  ],
  mimo: [
    { id: 'mimo-pro', label: 'Mimo Pro' },
    { id: 'mimo-flash', label: 'Mimo Flash' },
  ],
  freebuff: [{ id: 'freebuff-auto', label: 'Freebuff Auto' }],
  kiro: [
    { id: 'claude-sonnet-4.5', label: 'Claude Sonnet 4.5 (Default)' },
    { id: 'claude-haiku-4.5', label: 'Claude Haiku 4.5' },
  ],
  // Kimi Code uses the account default model established at login, so nothing is
  // hardcoded here — the same rationale as `cursor`.
  kimi: [],
  // Grok Build and Codewhale expose live model lists via their CLIs; discovery fills the picker.
  grok: [],
  codewhale: [],
  shell: [{ id: 'default', label: 'Default shell' }],
  wsl: [{ id: 'default', label: 'WSL' }],
}
