/** Pure helpers of the chat store: ids, preferences, planner wiring and Codex thread parameters. */
import { type ChatLive, IDLE_LIVE } from '../lib/chat/chatStream'
import { claudeLaunchExtras, graphifyRepoOf } from '../lib/mcp/claudeMcpConfigs'
import { chatPlannerId, orchestrationWasChosen } from '../lib/orchestrator/plannerIds'
import {
  agentHooksSettingsPath,
  type ChatModelInfo,
  codexMcpConfigWrite,
  orchestratorMcpConfigPath,
} from '../lib/tauri'
import type { ChatConversation } from '../lib/types'
import { CODEX_SANDBOX } from './chatStore.constants'
import type { ChatPaneKey, ChatState, CodexLink, CodexSkill } from './chatStore.types'
import { useProjectsStore } from './projectsStore'

export function mentionedSkills(text: string, skills: CodexSkill[]): CodexSkill[] {
  const names = new Set(Array.from(text.matchAll(/\$([\w:.-]+)/g), (match) => match[1]))
  return skills.filter((skill) => names.has(skill.name))
}

export function newestOpus(models: ChatModelInfo[] | null): string | undefined {
  return models?.find((model) => model.id.includes('opus'))?.id
}

export { chatPlannerId }

/** The config with the tools of Alethe, which its plugin in OpenCode reads. */
async function openCodeMcpConfigs(conv: ChatConversation): Promise<string[]> {
  const { preferences, projects } = useProjectsStore.getState()
  if (!preferences.enabledFeatures.orchestrator) return []
  const plannerId = chatPlannerId(conv.id)
  const wasChosen = orchestrationWasChosen(projects, plannerId)
  return orchestratorMcpConfigPath(plannerId, conv.title, 'opencode', conv.cwd, wasChosen).then(
    (path) => [path],
    () => [],
  )
}

export async function codexPlanner(conv: ChatConversation): Promise<string | null> {
  if (!useProjectsStore.getState().preferences.enabledFeatures.orchestrator) return null
  const plannerId = chatPlannerId(conv.id)
  try {
    await codexMcpConfigWrite(
      conv.cwd,
      plannerId,
      conv.title,
      'codex',
      orchestrationWasChosen(useProjectsStore.getState().projects, plannerId),
    )
    return plannerId
  } catch {
    return null
  }
}

// Subagent and tool hooks only; voice hooks would race the chat's own permission prompt
export async function chatHooksSettings(conv: ChatConversation): Promise<string | null> {
  if (!useProjectsStore.getState().preferences.enabledFeatures.orchestrator) return null
  return agentHooksSettingsPath(chatPlannerId(conv.id), true, undefined, false).catch(() => null)
}

/** The MCP servers a chat starts with. Codex reads its own from the folder instead. */
export async function chatMcpConfigs(conv: ChatConversation): Promise<string[]> {
  if (conv.agent === 'opencode') return openCodeMcpConfigs(conv)
  if (conv.agent === 'codex') return []
  const plannerId = chatPlannerId(conv.id)
  const project = useProjectsStore.getState().projects.find((item) => item.id === conv.projectId)
  const extras = await claudeLaunchExtras({
    ptyId: plannerId,
    cwd: conv.cwd,
    graphifyRepo: graphifyRepoOf(project, conv.cwd),
  }).catch(() => null)
  if (!extras) return []
  if (extras.orchestrator) {
    await orchestratorMcpConfigPath(
      plannerId,
      conv.title,
      'claude',
      conv.cwd,
      orchestrationWasChosen(useProjectsStore.getState().projects, plannerId),
    ).catch(() => undefined)
  }
  return extras.mcpConfigPaths
}

export function paneConversation(
  state: Pick<ChatState, 'panes' | 'gridPanes'>,
  pane: ChatPaneKey,
): string | null {
  return (typeof pane === 'number' ? state.panes[pane] : state.gridPanes[pane]) ?? null
}

export function paneOfConversation(
  state: Pick<ChatState, 'panes' | 'gridPanes'>,
  conversationId: string,
): ChatPaneKey | null {
  const index = state.panes.indexOf(conversationId)
  if (index >= 0) return index
  const grid = Object.entries(state.gridPanes).find(([, id]) => id === conversationId)
  return grid ? grid[0] : null
}

export function lastTurnStopped(conversations: ChatConversation[], id: string): boolean {
  const last = conversations.find((item) => item.id === id)?.messages.at(-1)
  return Boolean(
    last?.role === 'assistant' ? last.interrupted : last?.shell?.status === 'cancelled',
  )
}

export function newId(): string {
  return `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function liveOf(state: ChatState, id: string): ChatLive {
  return state.live[id] ?? IDLE_LIVE
}

export function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch (error) {
    console.warn('[chat] preference not saved', error)
  }
}

export function newCodexLink(): CodexLink {
  let resolve: (threadId: string) => void = () => undefined
  let reject: (error: Error) => void = () => undefined
  const ready = new Promise<string>((ok, fail) => {
    resolve = ok
    reject = fail
  })
  ready.catch(() => undefined)
  return { threadId: null, ready, resolve, reject, nextRequest: 10, waiting: new Map() }
}

export function codexApprovalPolicy(conv: ChatConversation): string {
  return conv.permissionMode === 'default' ? 'on-request' : 'never'
}

export function codexThreadParams(conv: ChatConversation): Record<string, unknown> {
  const params: Record<string, unknown> = {
    cwd: conv.cwd,
    approvalPolicy: codexApprovalPolicy(conv),
    sandbox: CODEX_SANDBOX[conv.permissionMode],
  }
  if (conv.model) params.model = conv.model
  if (conv.sessionId) params.threadId = conv.sessionId
  return params
}
