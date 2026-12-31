/**
 * How much of a conversation a handoff carries to the other agent: everything, or only the
 * messages the user wrote. The backend treats any other value as `user-only`.
 */
export type HandoffScope = 'full' | 'user-only'

export type ChatPermissionMode = 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions'

export type ChatApproval = {
  requestId: string | number
  agent: ChatAgent
  tool: string
  detail: string
  input: Record<string, unknown>
  suggestions?: unknown[]
  questions?: ChatQuestion[]
  /** What the action would change, when the agent says so in the request. */
  diffs?: ChatFileDiff[]
  at?: number
}
export type ChatQuestion = {
  id: string
  header: string
  question: string
  options: { label: string; description: string }[]
  multiSelect: boolean
  allowOther: boolean
}
export type ChatAgent = 'claude' | 'codex' | 'opencode'

export type ChatTextBlock = { kind: 'text'; text: string }
export type ChatThinkingBlock = { kind: 'thinking'; text: string; durationMs?: number }
export type ChatDiffHunk = { oldStart: number; newStart: number; lines: string[] }
export type ChatFileDiff = { path: string; hunks: ChatDiffHunk[] }
export type ChatTaskStatus = 'running' | 'completed' | 'failed' | 'stopped'
export type ChatToolBlock = {
  kind: 'tool'
  id: string
  name: string
  input: Record<string, unknown>
  result?: string
  isError?: boolean
  exitCode?: number
  diffs?: ChatFileDiff[]
  children?: ChatBlock[]
  task?: { status: ChatTaskStatus; progress?: string }
  startedAt: number
  endedAt?: number
}
export type ChatPlanStep = { text: string; status: 'pending' | 'inProgress' | 'completed' }
export type ChatPlanBlock = { kind: 'plan'; steps: ChatPlanStep[]; explanation?: string }
export type ChatCompactedBlock = { kind: 'notice'; notice: 'compacted'; tokens?: number }
/** Why a model did not answer. */
export type ChatModelFailure =
  'quota' | 'gone' | 'refused' | 'silent' | 'offline' | 'noTools' | 'failing'
/** The agent went on with another model in the middle of a turn. */
export type ChatModelSwitchBlock = {
  kind: 'notice'
  notice: 'modelSwitched'
  from: string
  to: string
  /** The name of the combo of Freeway that went on with `to`. */
  combo?: string
  reason?: ChatModelFailure
  /** What the provider answered. */
  error?: string
  /** How long the turn waited for `from`. */
  waitedMs?: number
}
export type ChatNoticeBlock = ChatCompactedBlock | ChatModelSwitchBlock
export type ChatBlock =
  ChatTextBlock | ChatThinkingBlock | ChatToolBlock | ChatPlanBlock | ChatNoticeBlock

export type ChatAttachment = { path: string; name: string; size: number; image: boolean }
/** `done` exited 0; `failed` exited with another code or could not start (`error`). */
export type ChatShellStatus = 'running' | 'done' | 'failed' | 'timedOut' | 'cancelled'
/** A `!command` the user ran from the composer, in the chat's folder. */
export type ChatShellRun = {
  status: ChatShellStatus
  exitCode?: number
  output?: string
  truncated?: boolean
  durationMs?: number
  error?: string
}
export type ChatUserMessage = {
  role: 'user'
  id: string
  text: string
  at: number
  attachments?: ChatAttachment[]
  turnId?: string
  // Set when the message is a shell command run by the app, not a prompt to the agent
  shell?: ChatShellRun
}
export type ChatHandoff = {
  fromId: string
  fromAgent: ChatAgent
  fromTitle: string
  context: string
  delivered?: boolean
}
export type ChatAssistantMessage = {
  role: 'assistant'
  id: string
  blocks: ChatBlock[]
  model?: string
  startedAt: number
  endedAt?: number
  durationMs?: number
  tokens?: number
  costUsd?: number
  error?: string
  interrupted?: boolean
  lastUuid?: string
}
export type ChatMessage = ChatUserMessage | ChatAssistantMessage

export type ChatConversation = {
  id: string
  agent: ChatAgent
  title: string
  cwd: string
  projectId: string | null
  model: string
  resolvedModel?: string
  effort?: string
  context?: { used: number; window?: number }
  permissionMode: ChatPermissionMode
  sessionId: string | null
  createdAt: number
  updatedAt: number
  untitled?: boolean
  openedInTerminalAt?: number
  /** The first conversation of a new user, whose first message is already written. */
  starter?: boolean
  resumeAt?: string
  handoff?: ChatHandoff
  // alethe_offer_chat tool id -> the chat it opened, or null once dismissed
  offers?: Record<string, string | null>
  messages: ChatMessage[]
}
