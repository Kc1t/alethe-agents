import type { ChatLive } from '../lib/chat/chatStream'
import type { FreewayCombo } from '../lib/chat/freewayCombo'
import {
  type ChatModelInfo,
  type ClaudeCatalog,
  type ClaudeCatalogCommand,
  type CodexModelOption,
  type FreewayStatus,
} from '../lib/tauri'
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

type AcpWaiter = {
  resolve: (result: Record<string, unknown>) => void
  reject: (error: Error) => void
}

/** The connection of a chat to an agent on the Agent Client Protocol. */
export type AcpLink = {
  sessionId: string | null
  nextRequest: number
  waiting: Map<number, AcpWaiter>
  /** Whether the agent shows that Alethe guards its permissions, and who waits for that. */
  guarded: boolean
  guardWaiters: Set<{ resolve: () => void; reject: (error: Error) => void }>
  /** Permission requests whose files are being looked up on disk. */
  checking: Set<string | number>
  /** The options the session reports: model, mode and, for some models, effort. */
  options: Record<string, unknown>[]
  /** The last model the chat asked for; the agent may have moved on from it by itself. */
  model: string | null
  /** The combo behind that model, as it was then: the person may change what is in it. */
  combo: FreewayCombo | undefined
  firstModel: string
  firstMode: string
  effortSet: boolean
  replaying: boolean
  inTurn: boolean
  /** Sent as the next message when the running turn ends. */
  followUp: string | null
}

/** A process on its way to being ready. */
export type ChatStarting = {
  cancelled: boolean
  /** Resolves when the start is over, whichever way it went. */
  settled: Promise<void>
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
  starter?: boolean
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
  openCodeModels: ChatModelInfo[] | null
  /** What Freeway offers OpenCode. Null while it is off. */
  openCodeFreeway: FreewayStatus | null
  /** Effort levels of each model a chat has been on, by the id it was picked with. */
  openCodeEfforts: Record<string, string[]>
  openCodeCommands: Record<string, ClaudeCatalogCommand[]>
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
  loadOpenCodeModels: () => Promise<void>
  /** Asks OpenCode again, from the folder of the chat. Resolves to whether it answered. */
  refreshOpenCodeModels: (folder?: string) => Promise<boolean>
  loadOpenCodeFreeway: () => Promise<void>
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
