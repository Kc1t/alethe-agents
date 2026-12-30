import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

import { AI_MEMORY_DEFAULT_PORT } from '../aiMemory'

export async function agentHooksEndpoint(): Promise<string> {
  return invoke('agent_hooks_endpoint')
}

export async function agentHooksToken(): Promise<string> {
  return invoke<string>('agent_hooks_token')
}

export type CodexAppServerEvent = Record<string, unknown>

export async function codexAppServerStart(id: string, cwd: string): Promise<void> {
  await invoke('codex_app_server_start', { id, cwd })
}

export async function codexAppServerSend(id: string, request: CodexAppServerEvent): Promise<void> {
  await invoke('codex_app_server_send', { id, request })
}

export async function codexAppServerStop(id: string): Promise<void> {
  await invoke('codex_app_server_stop', { id })
}

export function listenCodexAppServer(
  id: string,
  handler: (event: CodexAppServerEvent) => void,
): Promise<UnlistenFn> {
  return listen<CodexAppServerEvent>(`agent-sandbox-app-server://event/${id}`, (event) =>
    handler(event.payload),
  )
}

/**
 * The live capture consent, read fresh (never from the debounced `projects.json` on disk) so a
 * terminal opened right after the person flips the preference gets their current choice. The store
 * is imported lazily: it imports these bindings itself, and a static cycle breaks module mocks.
 */
async function liveAiMemoryPrefs(): Promise<{ enabled: boolean; port: number }> {
  const { useProjectsStore } = await import('../../stores/projectsStore')
  const prefs = useProjectsStore.getState().preferences
  return { enabled: prefs.enabledFeatures.aiMemory, port: AI_MEMORY_DEFAULT_PORT }
}

/**
 * Path of the hooks settings.json generated for Claude Code (agent_events.rs).
 * `orchestrator: false` writes the session-tracking-only variant (SessionStart/UserPromptSubmit),
 * without the subagent and tool-call hooks the orchestrator canvas needs.
 * `aiMemory` carries the live capture consent: when enabled, ai-memory's own hooks are merged into
 * this same file rather than into the person's own settings. It defaults to the live preference, so
 * a call site that forgets the argument still gets the person's actual choice; pass `null` explicitly
 * to opt a caller out of capture regardless of the preference (e.g. a demo sandbox).
 * `wsl` is for a Claude that runs inside WSL: Windows paths in the hook commands become `/mnt/...`.
 */
export async function agentHooksSettingsPath(
  plannerId: string,
  orchestrator = true,
  aiMemory?: { enabled: boolean; port: number } | null,
  voice = false,
  wsl = false,
): Promise<string> {
  if (aiMemory === undefined) aiMemory = await liveAiMemoryPrefs()
  return invoke<string>('agent_hooks_settings_path', {
    plannerId,
    orchestrator,
    aiMemoryEnabled: aiMemory?.enabled ?? false,
    aiMemoryPort: aiMemory?.port ?? null,
    voice,
    wsl,
  })
}

/**
 * Publishes the main window's subagent canvas for detached orchestration boards, or frees the
 * stored one when given null. Resolves whether a board is open.
 */
export async function setAgentCanvasMirror(snapshot: string | null): Promise<boolean> {
  return invoke<boolean>('set_agent_canvas_mirror', { snapshot })
}

/** The subagent canvas the main window last published, if it has published one. */
export async function agentCanvasMirror(): Promise<string | null> {
  return invoke<string | null>('agent_canvas_mirror')
}

/**
 * Writes the `[hooks]` block that reports this Codex terminal's own subagents back to Alethe,
 * tagged with `plannerId` (agent_events.rs). Codex has no http hook handler, so this points its
 * SubagentStart/Stop hooks at a small generated PowerShell forwarder instead.
 */
export async function codexHooksConfigWrite(repo: string, plannerId: string): Promise<void> {
  await invoke('codex_hooks_config_write', { repo, plannerId })
}

/** Registers this Codex terminal as an orchestrator planner via a generated stdio-to-http bridge. */
export async function codexMcpConfigWrite(
  repo: string,
  plannerId: string,
  plannerLabel: string,
  plannerAgent: string,
  /** The person already chose to orchestrate in this session. */
  orchestrate = false,
): Promise<void> {
  await invoke('codex_mcp_config_write', {
    repo,
    plannerId,
    plannerLabel,
    plannerAgent,
    orchestrate,
  })
}

export type InstalledAgent = { name: string; from_alethe: boolean }

export async function listInstalledAgents(folder: string): Promise<InstalledAgent[]> {
  return invoke<InstalledAgent[]>('list_installed_agents', { folder })
}

export async function economyAgentsEnabled(folder: string): Promise<boolean> {
  return invoke<boolean>('economy_agents_enabled', { folder })
}

export async function setEconomyAgents(folder: string, enabled: boolean): Promise<string[]> {
  return invoke<string[]>('set_economy_agents', { folder, enabled })
}

export async function installAgent(args: {
  folder: string
  name: string
  content: string
  force: boolean
}): Promise<string> {
  return invoke<string>('install_agent', args)
}

export async function uninstallAgent(folder: string, name: string, force = true): Promise<void> {
  await invoke('uninstall_agent', { folder, name, force })
}

export type DiscoveredModel = { id: string; label: string }

/** `folder` is the project the models are for: OpenCode may have providers set up only there. */
export async function discoverProviderModels(
  provider: string,
  folder?: string,
): Promise<DiscoveredModel[]> {
  return invoke<DiscoveredModel[]>('discover_provider_models', { provider, folder })
}

/** What Freeway made OpenCode use, with the names OpenCode gives its models. */
export type FreewayStatus = {
  /** The model picked in its panel, which goes before what the active combo has. */
  model: string | null
  /** Named lists of models to go through in order. `wait` is the seconds one may take to start. */
  combos: { id: string; name: string; order: string[]; wait?: number }[]
  active: string | null
  state: {
    /** What a new session starts on. */
    effective: string | null
    models: { ref: string; name: string }[]
    /** What a combo has and skips, because it cannot call tools. */
    noTools?: { ref: string; name: string }[]
    /** The model each combo would start on now, or null when it has none to use. */
    combos?: Record<string, string | null>
    /** The models that failed, until when each one is left alone and why. */
    spent?: Record<string, { until: number; reason?: string }>
    /** How long, in ms, a model of each provider may take to start before it counts as failed. */
    silence?: Record<string, number>
  } | null
}

/** Null while Freeway is off. Cheap enough to ask before each message. */
export async function openCodeFreewayInUse(): Promise<FreewayStatus | null> {
  return invoke<FreewayStatus | null>('opencode_freeway_in_use')
}

export type OpenCodeBridgeStatus = {
  directory: string
  state: 'working' | 'idle'
}

export function listenOpenCodeBridgeStatus(
  handler: (payload: OpenCodeBridgeStatus) => void,
): Promise<UnlistenFn> {
  return listen<OpenCodeBridgeStatus>('opencode-bridge-status', (event) => handler(event.payload))
}

/** Copies a validated `.ico` into app data as the icon of the custom agent `agentId`. */
export async function importCustomAgentIcon(sourcePath: string, agentId: string): Promise<void> {
  await invoke('import_custom_agent_icon', { sourcePath, agentId })
}

/** A custom agent's stored icon as a data URL; rejects when it has none. */
export async function customAgentIconDataUrl(agentId: string): Promise<string> {
  return invoke<string>('custom_agent_icon_data_url', { agentId })
}

export async function removeCustomAgentIcon(agentId: string): Promise<void> {
  await invoke('remove_custom_agent_icon', { agentId })
}
