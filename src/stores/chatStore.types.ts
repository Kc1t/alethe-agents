import type { AntigravityModel } from '../lib/chat/antigravityModels'
import type { ChatLive } from '../lib/chat/chatStream'
import { type ChatModelInfo, type ClaudeCatalog, type CodexModelOption } from '../lib/tauri'
import type {
  ChatAgent,
  ChatApproval,
  ChatAttachment,
  ChatConversation,
  ChatPermissionMode,
} from '../lib/types'

export type ChatDraftTarget = { cwd: string; projectId: string | null } | { scratch: true }

export type QueuedMessage = { id: string; text: string; attachments: ChatAttachment[] }

export type CodexSkill = { name: string; description: string; path: string }

export type ApprovalAnswer = {
  decision: 'allow' | 'allowSession' | 'deny'
  message?: string
  answers?: Record<string, string[]>
  mode?: ChatPermissionMode
}

export type ChatSessionImport = {
  agent: ChatAgent
  cwd: string
  projectId: string | null
  sessionId: string
  title?: string
  gridId?: string
}

export type ProcessInfo = { model: string; permissionMode: ChatPermissionMode; effort: string }

export type CodexLink = {
  threadId: string | null
  ready: Promise<string>
  resolve: (threadId: string) => void
  reject: (error: Error) => void
  nextRequest: number
  waiting: Map<number, { resolve: () => void; reject: (error: Error) => void }>
}

/** One option of an Agent Client Protocol permission request. */
export type AntigravityPermissionOption = { optionId: string; kind: string }

/** The Agent Client Protocol session behind an Antigravity chat. */
export type AntigravityLink = {
  sessionId: string | null
  nextRequest: number
  waiting: Map<
    number,
    { resolve: (result: Record<string, unknown>) => void; reject: (error: Error) => void }
  >
  /** What each open permission request accepts as an answer. */
  permissions: Map<string | number, AntigravityPermissionOption[]>
  /** Tools the person allowed for as long as this process runs. */
  allowedTools: Set<string>
}

export type ChatPaneKey = number | string

export type ChatOffer = {
  title: string
  brief: string
  agent?: ChatAgent
}

export type NewChatArgs = {
  agent: ChatAgent
  model?: string
  cwd: string
  projectId: string | null
  permissionMode?: ChatPermissionMode
}

export type ChatState = {
  loaded: boolean
  conversations: ChatConversation[]
  panes: (string | null)[]
  gridPanes: Record<string, string | null>
  focusedPane: ChatPaneKey
  live: Record<string, ChatLive>
  draftAgent: ChatAgent
  draftModel: string
  draftEffort: string
  draftPermissionMode: ChatPermissionMode
  draftTarget: ChatDraftTarget | null
  errors: Record<string, string | null>
  wide: boolean
  codexModels: CodexModelOption[] | null
  claudeModels: ChatModelInfo[] | null
  antigravityModels: AntigravityModel[] | null
  catalogs: Record<string, ClaudeCatalog | 'loading' | 'failed'>
  composerInsert: { pane: ChatPaneKey; text: string; nonce: number } | null
  codexSkills: CodexSkill[] | null
  fileIndex: Record<string, { files: string[]; at: number }>
  queued: Record<string, QueuedMessage[]>
  /** Queued message id -> id it was handed to the running turn with, until the agent reads it. */
  steering: Record<string, string>
  approvals: Record<string, ChatApproval[]>
  load: () => Promise<void>
  loadCodexModels: () => Promise<void>
  loadClaudeModels: () => Promise<void>
  loadAntigravityModels: () => Promise<void>
  loadCatalog: (cwd: string, force?: boolean) => Promise<void>
  insertIntoComposer: (text: string) => void
  loadCodexSkills: () => Promise<void>
  loadFiles: (cwd: string) => Promise<void>
  unqueue: (conversationId: string, queuedId: string) => void
  sendQueued: (conversationId: string, queuedId: string) => Promise<void>
  answerApproval: (
    conversationId: string,
    requestId: string | number,
    answer: ApprovalAnswer,
  ) => Promise<void>
  rewind: (conversationId: string, messageId: string) => Promise<string | null>
  compactCodex: (conversationId: string) => Promise<void>
  cycleMode: (pane: ChatPaneKey) => void
  newConversation: (pane?: ChatPaneKey) => void
  createConversation: (args: NewChatArgs) => string
  bindGridPane: (key: string, conversationId: string | null) => void
  select: (id: string) => void
  focusPane: (pane: ChatPaneKey) => void
  split: () => void
  closePane: (pane: ChatPaneKey) => void
  remove: (id: string) => void
  setDraftTarget: (target: ChatDraftTarget) => void
  setDraftAgent: (agent: ChatAgent, model?: string) => void
  setModel: (pane: ChatPaneKey, model: string) => void
  setEffort: (pane: ChatPaneKey, effort: string) => void
  setPermissionMode: (pane: ChatPaneKey, mode: ChatPermissionMode) => void
  toggleWide: () => void
  send: (pane: ChatPaneKey, text: string, attachments?: ChatAttachment[]) => Promise<void>
  continueElsewhere: (id: string, agent: ChatAgent, model: string) => void
  spinOff: (sourceId: string, toolId: string, offer: ChatOffer) => string | null
  dismissOffer: (sourceId: string, toolId: string) => void
  openBeside: (sourceId: string, id: string) => void
  interrupt: (id: string) => Promise<void>
  release: (id: string) => Promise<void>
  reclaim: (id: string) => void
  rename: (id: string, title: string) => void
  continueSession: (session: ChatSessionImport, show?: boolean) => Promise<string>
}
