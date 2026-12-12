import type { UnlistenFn } from '@tauri-apps/api/event'
import { create } from 'zustand'

import { agentLabel } from '../lib/agentProviders'
import { aletheAction } from '../lib/chatOrchestration'
import {
  applyClaudeEvent,
  applyCodexEvent,
  applyProcessExit,
  type ChatLive,
  codexCommandText,
  codexTurnsToMessages,
  handoffContext,
  IDLE_LIVE,
  titleFromPrompt,
  transcriptToMessages,
} from '../lib/chatStream'
import { claudeLaunchExtras, graphifyRepoOf } from '../lib/claudeMcpConfigs'
import { loadClaudeUsage } from '../lib/claudeUsageCache'
import { getLocale, translate } from '../lib/i18n'
import { notifyAgentDone } from '../lib/notifications'
import { scanSkills } from '../lib/skillsScan'
import {
  agentHooksSettingsPath,
  chatClaudeCatalog,
  chatClaudeModels,
  type ChatExit,
  chatInterrupt,
  chatListFiles,
  type ChatModelInfo,
  chatReadImage,
  chatScratchDir,
  chatSend,
  chatSessionHistory,
  chatStart,
  chatStop,
  chatWrite,
  type ClaudeCatalog,
  codexMcpConfigWrite,
  type CodexModelOption,
  listenChatEvents,
  listenChatExit,
  orchestratorCodexModels,
  orchestratorMcpConfigPath,
} from '../lib/tauri'
import type {
  ChatAgent,
  ChatApproval,
  ChatAttachment,
  ChatConversation,
  ChatPermissionMode,
  ChatQuestion,
} from '../lib/types'
import {
  loadConversations,
  messagesLoader,
  messagesOnDisk,
  saveConversations,
  withoutSavedMessages,
} from './chatStore.persistence'
import { withConversation, withoutKey } from './chatStore.records'
import { withFileIndexEntry } from './chatStore.retention'
import { type ConversationChange, createStreamQueue, isStreamDelta } from './chatStore.streamQueue'
import { useProjectsStore } from './projectsStore'
import { useUiStore } from './uiStore'

const SAVE_DEBOUNCE_MS = 500
const SAVE_MAX_WAIT_MS = 5000
const API_IMAGE_LIMIT = 5 * 1024 * 1024
const MAX_PANES = 3
const WIDE_KEY = 'alethe.chat.wide'
const AGENT_KEY = 'alethe.chat.agent'
const THREAD_REQUEST_ID = 2

export const DEFAULT_MODEL: Record<ChatAgent, string> = { claude: 'opus', codex: '' }

const CODEX_SANDBOX: Record<ChatPermissionMode, string> = {
  default: 'workspace-write',
  plan: 'read-only',
  acceptEdits: 'workspace-write',
  bypassPermissions: 'danger-full-access',
}

export type ChatDraftTarget = { cwd: string; projectId: string | null } | { scratch: true }

export type QueuedMessage = { id: string; text: string; attachments: ChatAttachment[] }

export type CodexSkill = { name: string; description: string; path: string }

export function mentionedSkills(text: string, skills: CodexSkill[]): CodexSkill[] {
  const names = new Set(Array.from(text.matchAll(/\$([\w:.-]+)/g), (match) => match[1]))
  return skills.filter((skill) => names.has(skill.name))
}

export type ApprovalAnswer = {
  decision: 'allow' | 'allowSession' | 'deny'
  message?: string
  answers?: Record<string, string[]>
  mode?: ChatPermissionMode
}

export const PERMISSION_CYCLE: ChatPermissionMode[] = [
  'default',
  'acceptEdits',
  'plan',
  'bypassPermissions',
]

export type ChatSessionImport = {
  agent: ChatAgent
  cwd: string
  projectId: string | null
  sessionId: string
  title?: string
  gridId?: string
}

type ProcessInfo = { model: string; permissionMode: ChatPermissionMode; effort: string }

type CodexLink = {
  threadId: string | null
  ready: Promise<string>
  resolve: (threadId: string) => void
  reject: (error: Error) => void
  nextRequest: number
  waiting: Map<number, { resolve: () => void; reject: (error: Error) => void }>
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
}

type ChatState = {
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
  catalogs: Record<string, ClaudeCatalog | 'loading' | 'failed'>
  composerInsert: { pane: ChatPaneKey; text: string; nonce: number } | null
  codexSkills: CodexSkill[] | null
  fileIndex: Record<string, { files: string[]; at: number }>
  queued: Record<string, QueuedMessage[]>
  approvals: Record<string, ChatApproval[]>
  load: () => Promise<void>
  loadCodexModels: () => Promise<void>
  loadClaudeModels: () => Promise<void>
  loadCatalog: (cwd: string, force?: boolean) => Promise<void>
  insertIntoComposer: (text: string) => void
  loadCodexSkills: () => Promise<void>
  loadFiles: (cwd: string) => Promise<void>
  unqueue: (conversationId: string, queuedId: string) => void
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

const processes = new Map<string, ProcessInfo>()
const filesLoading = new Set<string>()
const FILE_INDEX_TTL_MS = 30_000

export function chatPlannerId(conversationId: string): string {
  return `chat-${conversationId}`
}

async function codexPlanner(conv: ChatConversation): Promise<string | null> {
  if (!useProjectsStore.getState().preferences.enabledFeatures.orchestrator) return null
  const plannerId = chatPlannerId(conv.id)
  try {
    await codexMcpConfigWrite(conv.cwd, plannerId, conv.title, 'codex')
    return plannerId
  } catch {
    return null
  }
}

// Subagent and tool hooks only; voice hooks would race the chat's own permission prompt
async function chatHooksSettings(conv: ChatConversation): Promise<string | null> {
  if (!useProjectsStore.getState().preferences.enabledFeatures.orchestrator) return null
  return agentHooksSettingsPath(chatPlannerId(conv.id), true, undefined, false).catch(() => null)
}

async function chatMcpConfigs(conv: ChatConversation): Promise<string[]> {
  const plannerId = chatPlannerId(conv.id)
  const project = useProjectsStore.getState().projects.find((item) => item.id === conv.projectId)
  const extras = await claudeLaunchExtras({
    ptyId: plannerId,
    cwd: conv.cwd,
    graphifyRepo: graphifyRepoOf(project, conv.cwd),
  }).catch(() => null)
  if (!extras) return []
  if (extras.orchestrator) {
    await orchestratorMcpConfigPath(plannerId, conv.title, 'claude', conv.cwd).catch(
      () => undefined,
    )
  }
  return extras.mcpConfigPaths
}
const listeners = new Map<string, UnlistenFn[]>()
const starting = new Map<string, { cancelled: boolean }>()
const CANCELLED = 'chat start cancelled'
let saveBlocked = false
const codexLinks = new Map<string, CodexLink>()
let saveTimer: ReturnType<typeof setTimeout> | null = null
let saveSince = 0
let loading: Promise<void> | null = null
let codexModelsLoading: Promise<void> | null = null
let claudeModelsLoading: Promise<void> | null = null

export function paneConversation(
  state: Pick<ChatState, 'panes' | 'gridPanes'>,
  pane: ChatPaneKey,
): string | null {
  return (typeof pane === 'number' ? state.panes[pane] : state.gridPanes[pane]) ?? null
}

function newId(): string {
  return `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function detach(id: string) {
  for (const unlisten of listeners.get(id) ?? []) unlisten()
  listeners.delete(id)
  processes.delete(id)
  const link = codexLinks.get(id)
  link?.reject(new Error('process stopped'))
  for (const waiter of link?.waiting.values() ?? []) waiter.reject(new Error('process stopped'))
  codexLinks.delete(id)
}

function liveOf(state: ChatState, id: string): ChatLive {
  return state.live[id] ?? IDLE_LIVE
}

function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch (error) {
    console.warn('[chat] preference not saved', error)
  }
}

function newCodexLink(): CodexLink {
  let resolve: (threadId: string) => void = () => undefined
  let reject: (error: Error) => void = () => undefined
  const ready = new Promise<string>((ok, fail) => {
    resolve = ok
    reject = fail
  })
  ready.catch(() => undefined)
  return { threadId: null, ready, resolve, reject, nextRequest: 10, waiting: new Map() }
}

function codexApprovalPolicy(conv: ChatConversation): string {
  return conv.permissionMode === 'default' ? 'on-request' : 'never'
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function claudeQuestions(input: Record<string, unknown>): ChatQuestion[] | undefined {
  if (!Array.isArray(input.questions)) return undefined
  return input.questions.flatMap((raw) => {
    const item = (raw ?? {}) as Record<string, unknown>
    const question = text(item.question)
    if (!question) return []
    const options = Array.isArray(item.options) ? item.options : []
    return [
      {
        id: question,
        header: text(item.header),
        question,
        options: options.map((option) => {
          const record = (option ?? {}) as Record<string, unknown>
          return { label: text(record.label), description: text(record.description) }
        }),
        multiSelect: item.multiSelect === true,
        allowOther: true,
      },
    ]
  })
}

function codexQuestions(params: Record<string, unknown>): ChatQuestion[] {
  const questions = Array.isArray(params.questions) ? params.questions : []
  return questions.flatMap((raw) => {
    const item = (raw ?? {}) as Record<string, unknown>
    const id = text(item.id)
    if (!id) return []
    const options = Array.isArray(item.options) ? item.options : []
    return [
      {
        id,
        header: text(item.header),
        question: text(item.question),
        options: options.map((option) => {
          const record = (option ?? {}) as Record<string, unknown>
          return { label: text(record.label), description: text(record.description) }
        }),
        multiSelect: false,
        allowOther: item.isOther === true || options.length === 0,
      },
    ]
  })
}

function approvalDetail(input: Record<string, unknown>, fallback: string): string {
  return (
    text(input.command) ||
    text(input.file_path) ||
    text(input.path) ||
    text(input.url) ||
    text(input.pattern) ||
    text(input.description) ||
    (Object.keys(input).length > 0 ? JSON.stringify(input, null, 2).slice(0, 4000) : fallback)
  )
}

function codexThreadParams(conv: ChatConversation): Record<string, unknown> {
  const params: Record<string, unknown> = {
    cwd: conv.cwd,
    approvalPolicy: codexApprovalPolicy(conv),
    sandbox: CODEX_SANDBOX[conv.permissionMode],
  }
  if (conv.model) params.model = conv.model
  if (conv.sessionId) params.threadId = conv.sessionId
  return params
}

const savedAgent: ChatAgent = readPreference(AGENT_KEY) === 'codex' ? 'codex' : 'claude'

export const useChatStore = create<ChatState>((set, get, api) => {
  const diskMessages = messagesLoader<ChatState>(set)
  const scheduleSave = () => {
    if (!get().loaded || saveBlocked) return
    if (saveTimer) {
      // A long stream keeps pushing the debounce back; let a pending save run after the cap
      if (Date.now() - saveSince >= SAVE_MAX_WAIT_MS) return
      clearTimeout(saveTimer)
    } else {
      saveSince = Date.now()
    }
    saveTimer = setTimeout(() => {
      saveTimer = null
      void saveConversations(() => get().conversations).then(() =>
        set((state) => withoutSavedMessages(state) ?? state),
      )
    }, SAVE_DEBOUNCE_MS)
  }
  const applyChange = (id: string, change: ConversationChange<ChatConversation, ChatLive>) => {
    if (messagesOnDisk(id))
      return void diskMessages.show(id).then(() => !messagesOnDisk(id) && update(id, change))
    let finished = false
    set((state) => {
      const conv = state.conversations.find((item) => item.id === id)
      if (!conv) return state
      const before = liveOf(state, id)
      const next = change(conv, before)
      finished = before.busy && !next.live.busy
      return {
        conversations: withConversation(state.conversations, next.conv),
        live: { ...state.live, [id]: next.live },
      }
    })
    scheduleSave()
    if (finished) {
      if (get().approvals[id]?.length)
        set((state) => ({ approvals: { ...state.approvals, [id]: [] } }))
      notifyTurnDone(id)
      window.setTimeout(() => flushQueue(id), 0)
    }
  }
  const { update, push: updateStream } = createStreamQueue(applyChange)

  const deliverTurn = async (
    conversationId: string,
    prompt: string,
    attachments: ChatAttachment[],
    pane: ChatPaneKey | null = null,
  ) => {
    const now = Date.now()
    update(conversationId, (conv) => ({
      conv: {
        ...conv,
        ...(conv.untitled ? { title: titleFromPrompt(prompt), untitled: undefined } : {}),
        updatedAt: now,
        openedInTerminalAt: undefined,
        messages: [
          ...conv.messages,
          {
            role: 'user',
            id: `u-${now}`,
            text: prompt,
            at: now,
            attachments: attachments.length > 0 ? attachments : undefined,
          },
          {
            role: 'assistant',
            id: `a-${now}`,
            blocks: [],
            model: conv.resolvedModel,
            startedAt: now,
          },
        ],
      },
      live: { ...IDLE_LIVE, busy: true },
    }))
    const conv = get().conversations.find((item) => item.id === conversationId)
    if (!conv) return
    try {
      await ensureProcess(conv)
      const handoff = conv.handoff && !conv.handoff.delivered ? conv.handoff : null
      const outgoing = handoff ? `${handoff.context}\n\n---\n\n${prompt}` : prompt
      await deliver(conv, outgoing, attachments)
      if (handoff) {
        update(conversationId, (current, live) => ({
          conv: current.handoff
            ? { ...current, handoff: { ...current.handoff, delivered: true } }
            : current,
          live,
        }))
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message === CANCELLED) return
      const errorPane = pane ?? paneShowing(conversationId)
      if (errorPane !== null) setPaneError(errorPane, message)
      failTurn(conversationId, message)
    }
  }

  const paneShowing = (id: string): ChatPaneKey | null => {
    const index = get().panes.indexOf(id)
    if (index >= 0) return index
    return Object.keys(get().gridPanes).find((key) => get().gridPanes[key] === id) ?? null
  }

  const isWatching = (id: string) =>
    ((useUiStore.getState().activeView === 'chat' && get().panes.includes(id)) ||
      (useUiStore.getState().activeView === 'workspace' &&
        Object.values(get().gridPanes).includes(id))) &&
    document.visibilityState === 'visible' &&
    document.hasFocus()

  const notifyTurnDone = (id: string) => {
    const conv = get().conversations.find((item) => item.id === id)
    const last = conv?.messages.at(-1)
    if (!conv || last?.role !== 'assistant' || last.interrupted) return
    if (isWatching(id)) return
    const locale = getLocale()
    const reply = last.blocks
      .filter((block) => block.kind === 'text')
      .map((block) => (block.kind === 'text' ? block.text : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    const body = last.error
      ? `${conv.title} · ${last.error}`
      : reply
        ? `${conv.title} · ${reply.slice(0, 140)}`
        : conv.title
    void notifyAgentDone(
      translate(locale, 'notif.agentDoneTitle', { agent: agentLabel(conv.agent) }),
      body,
      { agent: conv.agent },
    )
  }

  const addApproval = (id: string, approval: ChatApproval) => {
    set((state) => ({
      approvals: {
        ...state.approvals,
        [id]: [...(state.approvals[id] ?? []), { ...approval, at: approval.at ?? Date.now() }],
      },
    }))
    const conv = get().conversations.find((item) => item.id === id)
    if (!conv || isWatching(id)) return
    const locale = getLocale()
    void notifyAgentDone(
      translate(locale, 'chatMode.approval.asks', {
        agent: agentLabel(approval.agent),
        tool: approval.tool,
      }),
      `${conv.title} · ${approval.detail.slice(0, 140)}`,
      { agent: approval.agent },
    )
  }

  const dropApproval = (id: string, requestId: string | number) =>
    set((state) => ({
      approvals: {
        ...state.approvals,
        [id]: (state.approvals[id] ?? []).filter((item) => item.requestId !== requestId),
      },
    }))

  const syncCommands = (cwd: string, raw: unknown) => {
    const catalog = get().catalogs[cwd]
    if (!catalog || typeof catalog === 'string' || !Array.isArray(raw)) return
    const commands = raw.flatMap((item) => {
      const record = (item ?? {}) as Record<string, unknown>
      const name = text(record.name)
      return name
        ? [{ name, description: text(record.description), argumentHint: text(record.argumentHint) }]
        : []
    })
    if (commands.length === 0) return
    set((state) => ({ catalogs: { ...state.catalogs, [cwd]: { ...catalog, commands } } }))
  }

  const claudeControl = async (id: string, request: Record<string, unknown>) => {
    const running = processes.get(id)
    const conv = get().conversations.find((item) => item.id === id)
    if (!running || conv?.agent !== 'claude') return false
    try {
      await chatWrite(id, {
        type: 'control_request',
        request_id: `ctl-${Date.now().toString(36)}`,
        request,
      })
      return true
    } catch {
      return false
    }
  }

  const flushQueue = (id: string) => {
    const [first, ...rest] = get().queued[id] ?? []
    if (!first || liveOf(get(), id).busy) return
    const last = get()
      .conversations.find((item) => item.id === id)
      ?.messages.at(-1)
    if (last?.role === 'assistant' && last.interrupted) return
    set((state) => ({ queued: { ...state.queued, [id]: rest } }))
    void deliverTurn(id, first.text, first.attachments)
  }

  const failTurn = (id: string, reason: string) =>
    update(id, (conv, live) =>
      applyProcessExit(conv, { ...live, stderr: reason }, null, Date.now()),
    )

  const setPaneError = (pane: ChatPaneKey, error: string | null) =>
    set((state) => ({ errors: { ...state.errors, [pane]: error } }))

  const openInFocused = (id: string | null) =>
    set((state) => {
      const focused = state.focusedPane
      if (typeof focused === 'string') {
        if (id === null) return state
        return {
          gridPanes: { ...state.gridPanes, [focused]: id },
          errors: { ...state.errors, [focused]: null },
        }
      }
      if (id !== null) {
        const already = state.panes.indexOf(id)
        if (already >= 0) return { focusedPane: already }
      }
      const panes = [...state.panes]
      panes[focused] = id
      return { panes, errors: { ...state.errors, [focused]: null } }
    })

  const onCodexMessage = (id: string, message: Record<string, unknown>) => {
    const link = codexLinks.get(id)
    const requestId = message.id
    const method = typeof message.method === 'string' ? message.method : null
    if (requestId !== undefined && method) {
      const conv = get().conversations.find((item) => item.id === id)
      const params = (message.params ?? {}) as Record<string, unknown>
      const approvable =
        method === 'item/commandExecution/requestApproval' ||
        method === 'item/fileChange/requestApproval'
      if (method === 'item/tool/requestUserInput') {
        const questions = codexQuestions(params)
        addApproval(id, {
          requestId: requestId as string | number,
          agent: 'codex',
          tool: 'AskUserQuestion',
          detail: questions.map((question) => question.question).join('\n'),
          input: params,
          questions,
        })
        return
      }
      if (approvable && conv?.permissionMode === 'default') {
        const isCommand = method.includes('commandExecution')
        const command = codexCommandText(params.command)
        addApproval(id, {
          requestId: requestId as string | number,
          agent: 'codex',
          tool: isCommand ? 'Bash' : 'Edit',
          detail: command || text(params.reason) || text(params.grantRoot) || method,
          input: params,
        })
        return
      }
      if (approvable) {
        const decision = conv?.permissionMode === 'bypassPermissions' ? 'accept' : 'decline'
        void chatWrite(id, { id: requestId, result: { decision } })
        return
      }
      void chatWrite(id, {
        id: requestId,
        error: { code: -32601, message: `${method} is not supported in Alethe chat` },
      })
      return
    }
    if (requestId === THREAD_REQUEST_ID && link) {
      const error = message.error as { message?: string } | undefined
      if (error) {
        link.reject(new Error(error.message ?? 'codex did not open the thread'))
        return
      }
      const result = (message.result ?? {}) as {
        thread?: { id?: string; turns?: unknown[]; name?: string | null; preview?: string }
        model?: string
      }
      const threadId = result.thread?.id
      if (!threadId) {
        link.reject(new Error('codex did not return a thread'))
        return
      }
      link.threadId = threadId
      update(id, (conv, live) => {
        const resumed = {
          ...conv,
          sessionId: threadId,
          resolvedModel: result.model ?? conv.resolvedModel,
        }
        const turns = result.thread?.turns ?? []
        if (conv.messages.length > 0 || turns.length === 0) return { conv: resumed, live }
        const history = { ...resumed, ...codexTurnsToMessages(resumed, turns) }
        const firstPrompt = history.messages.find((item) => item.role === 'user')
        const untitled = conv.title === conv.sessionId?.slice(0, 8)
        const title =
          untitled && (result.thread?.name || firstPrompt)
            ? (result.thread?.name ??
              titleFromPrompt(firstPrompt?.role === 'user' ? firstPrompt.text : ''))
            : conv.title
        return { conv: { ...history, title }, live }
      })
      link.resolve(threadId)
      return
    }
    const waiter =
      typeof requestId === 'number' && !method ? link?.waiting.get(requestId) : undefined
    if (waiter && typeof requestId === 'number') {
      link?.waiting.delete(requestId)
      if (message.error) {
        waiter.reject(new Error((message.error as { message?: string }).message ?? 'failed'))
      } else {
        waiter.resolve()
      }
      return
    }
    if (typeof requestId === 'number' && !method && message.error) {
      const error = message.error as { message?: string }
      failTurn(id, error.message ?? 'codex refused the turn')
      return
    }
    const apply = isStreamDelta('codex', message) ? updateStream : update
    apply(id, (current, live) => applyCodexEvent(current, live, message, Date.now()))
  }

  const ensureProcess = async (conv: ChatConversation) => {
    const running = processes.get(conv.id)
    if (
      running &&
      running.model === conv.model &&
      running.permissionMode === conv.permissionMode &&
      (conv.agent === 'codex' || running.effort === (conv.effort ?? ''))
    )
      return
    const token = { cancelled: false }
    starting.set(conv.id, token)
    if (running) {
      detach(conv.id)
      await chatStop(conv.id)
    }
    const isCodex = conv.agent === 'codex'
    if (isCodex) codexLinks.set(conv.id, newCodexLink())
    let pid: number | null = null
    let earlyExit: ChatExit | null = null
    const onExit = ({ code }: ChatExit) => {
      detach(conv.id)
      update(conv.id, (current, live) => applyProcessExit(current, live, code, Date.now()))
    }
    const unlistenEvent = await listenChatEvents(conv.id, (event) => {
      if (isCodex) {
        onCodexMessage(conv.id, event)
        return
      }
      if (event.type === 'control_request') {
        const request = (event.request ?? {}) as Record<string, unknown>
        if (request.subtype === 'can_use_tool') {
          const input = (request.input ?? {}) as Record<string, unknown>
          const tool = text(request.tool_name) || 'Tool'
          // The offer only shows a card the person answers, so asking first would ask twice
          if (aletheAction(tool) === 'offer_chat') {
            void chatWrite(conv.id, {
              type: 'control_response',
              response: {
                subtype: 'success',
                request_id: text(event.request_id),
                response: { behavior: 'allow', updatedInput: input },
              },
            }).catch(() => undefined)
            return
          }
          addApproval(conv.id, {
            requestId: text(event.request_id),
            agent: 'claude',
            tool,
            detail: approvalDetail(input, text(request.description) || tool),
            input,
            suggestions: Array.isArray(request.permission_suggestions)
              ? request.permission_suggestions
              : undefined,
            questions: tool === 'AskUserQuestion' ? claudeQuestions(input) : undefined,
          })
        }
        return
      }
      if (event.type === 'control_cancel_request') {
        dropApproval(conv.id, text(event.request_id))
        return
      }
      if (event.type === 'system' && event.subtype === 'commands_changed') {
        syncCommands(conv.cwd, event.commands)
        return
      }
      const wasBusy = liveOf(get(), conv.id).busy
      const apply = isStreamDelta('claude', event) ? updateStream : update
      apply(conv.id, (current, live) => applyClaudeEvent(current, live, event, Date.now()))
      const running = processes.get(conv.id)
      const mode = get().conversations.find((item) => item.id === conv.id)?.permissionMode
      if (running && mode && event.type === 'system') running.permissionMode = mode
      if (wasBusy && event.type === 'result') void loadClaudeUsage(true)
    })
    // A restarted chat reuses the event names, so a late exit from the old process must not count
    const unlistenExit = await listenChatExit(conv.id, (payload) => {
      if (pid === null) earlyExit = payload
      else if (payload.pid === undefined || payload.pid === pid) onExit(payload)
    })
    listeners.set(conv.id, [unlistenEvent, unlistenExit])
    try {
      pid = await chatStart({
        id: conv.id,
        agent: conv.agent,
        cwd: conv.cwd,
        model: conv.model || null,
        permissionMode: conv.permissionMode,
        resumeSessionId: isCodex ? null : conv.sessionId,
        resumeAt: isCodex ? null : (conv.resumeAt ?? null),
        effort: isCodex ? null : conv.effort || null,
        mcpConfigs: isCodex ? [] : await chatMcpConfigs(conv),
        plannerId: isCodex ? await codexPlanner(conv) : null,
        settingsPath: isCodex ? null : await chatHooksSettings(conv),
      })
      const exited = earlyExit as ChatExit | null
      if (exited && (exited.pid === undefined || exited.pid === pid)) {
        onExit(exited)
        throw new Error('process ended')
      }
      if (token.cancelled) throw new Error(CANCELLED)
      if (isCodex) {
        await chatWrite(conv.id, {
          id: 1,
          method: 'initialize',
          params: {
            clientInfo: { name: 'alethe-chat', title: 'Alethe', version: '1' },
            capabilities: { experimentalApi: true },
          },
        })
        await chatWrite(conv.id, { method: 'initialized' })
        await chatWrite(conv.id, {
          id: THREAD_REQUEST_ID,
          method: conv.sessionId ? 'thread/resume' : 'thread/start',
          params: codexThreadParams(conv),
        })
      }
    } catch (error) {
      detach(conv.id)
      if (token.cancelled) void chatStop(conv.id)
      throw error
    } finally {
      if (starting.get(conv.id) === token) starting.delete(conv.id)
    }
    processes.set(conv.id, {
      model: conv.model,
      permissionMode: conv.permissionMode,
      effort: conv.effort ?? '',
    })
  }

  const deliver = async (conv: ChatConversation, prompt: string, attachments: ChatAttachment[]) => {
    const images: { attachment: ChatAttachment; data?: { mime: string; data: string } }[] = []
    const listed: ChatAttachment[] = []
    for (const attachment of attachments) {
      if (!attachment.image) continue
      if (conv.agent === 'codex') {
        images.push({ attachment })
        continue
      }
      try {
        const data = await chatReadImage(attachment.path)
        // The API caps an image at 5 MB of base64; bigger ones go as a path the agent reads itself
        if (data.data.length > API_IMAGE_LIMIT) listed.push(attachment)
        else images.push({ attachment, data })
      } catch {
        listed.push(attachment)
      }
    }
    const paths = [...attachments.filter((item) => !item.image), ...listed].map((item) => item.path)
    const text =
      paths.length > 0
        ? `${prompt}\n\nAttached files (read them from disk):\n${paths.map((path) => `- ${path}`).join('\n')}`
        : prompt
    if (conv.agent !== 'codex') {
      await chatSend(conv.id, [
        { type: 'text', text },
        ...images.flatMap(({ data }) =>
          data
            ? [
                {
                  type: 'image',
                  source: { type: 'base64', media_type: data.mime, data: data.data },
                },
              ]
            : [],
        ),
      ])
      return
    }
    const link = codexLinks.get(conv.id)
    if (!link) throw new Error('codex is not running')
    const threadId = await link.ready
    link.nextRequest += 1
    await chatWrite(conv.id, {
      id: link.nextRequest,
      method: 'turn/start',
      params: {
        threadId,
        input: [
          { type: 'text', text },
          ...images.map(({ attachment }) => ({ type: 'localImage', path: attachment.path })),
          ...mentionedSkills(prompt, get().codexSkills ?? []).map((skill) => ({
            type: 'skill',
            name: skill.name,
            path: skill.path,
          })),
        ],
        approvalPolicy: codexApprovalPolicy(conv),
        ...(conv.effort ? { effort: conv.effort } : {}),
      },
    })
  }

  return {
    loaded: false,
    conversations: [],
    panes: [null],
    gridPanes: {},
    focusedPane: 0,
    live: {},
    draftAgent: savedAgent,
    draftModel: DEFAULT_MODEL[savedAgent],
    draftEffort: '',
    draftPermissionMode: 'acceptEdits',
    draftTarget: null,
    errors: {},
    wide: readPreference(WIDE_KEY) === '1',
    codexModels: null,
    claudeModels: null,
    catalogs: {},
    composerInsert: null,
    codexSkills: null,
    fileIndex: {},
    queued: {},
    approvals: {},

    load: () => {
      loading ??= (async () => {
        try {
          api.subscribe(diskMessages.showShown)
          set({ conversations: await loadConversations(), loaded: true })
        } catch (error) {
          console.warn('[chat] load failed; saving is off until the next launch', error)
          saveBlocked = true
          set({ loaded: true })
        }
      })()
      return loading
    },

    loadFiles: async (cwd) => {
      if (!cwd || filesLoading.has(cwd)) return
      const cached = get().fileIndex[cwd]
      if (cached && Date.now() - cached.at < FILE_INDEX_TTL_MS) return
      filesLoading.add(cwd)
      try {
        const files = await chatListFiles(cwd)
        set((state) => ({ fileIndex: withFileIndexEntry(state.fileIndex, cwd, files, Date.now()) }))
      } catch (error) {
        console.warn('[chat] file list unavailable', error)
        set((state) => ({ fileIndex: withFileIndexEntry(state.fileIndex, cwd, [], Date.now()) }))
      } finally {
        filesLoading.delete(cwd)
      }
    },

    loadCodexSkills: async () => {
      try {
        const snapshots = await scanSkills()
        const seen = new Set<string>()
        const skills = snapshots
          .filter((snapshot) => snapshot.agent === 'codex' || snapshot.agent === 'shared')
          .flatMap((snapshot) => snapshot.skills)
          .filter((skill) => !seen.has(skill.name) && Boolean(seen.add(skill.name)))
          .map((skill) => ({
            name: skill.name,
            description: skill.description,
            path: /\.md$/i.test(skill.resolvedPath)
              ? skill.resolvedPath
              : `${skill.resolvedPath}/SKILL.md`,
          }))
        set({ codexSkills: skills })
      } catch (error) {
        console.warn('[chat] codex skills unavailable', error)
        set({ codexSkills: [] })
      }
    },

    insertIntoComposer: (text) =>
      set((state) => ({
        composerInsert: {
          pane: state.focusedPane,
          text,
          nonce: (state.composerInsert?.nonce ?? 0) + 1,
        },
      })),

    loadCatalog: async (cwd, force = false) => {
      const current = get().catalogs[cwd]
      if (current === 'loading' || (current && current !== 'failed' && !force)) return
      set((state) => ({ catalogs: { ...state.catalogs, [cwd]: 'loading' } }))
      try {
        const catalog = await chatClaudeCatalog(cwd)
        set((state) => ({ catalogs: { ...state.catalogs, [cwd]: catalog } }))
      } catch (error) {
        console.warn('[chat] claude catalog unavailable', error)
        set((state) => ({ catalogs: { ...state.catalogs, [cwd]: 'failed' } }))
      }
    },

    loadClaudeModels: () => {
      if (get().claudeModels) return Promise.resolve()
      claudeModelsLoading ??= chatClaudeModels()
        .then((models) => {
          set({ claudeModels: models })
          const { draftAgent, draftModel } = get()
          if (draftAgent === 'claude' && draftModel === DEFAULT_MODEL.claude) {
            const opus = models.find((model) => model.id.includes('opus'))
            if (opus) set({ draftModel: opus.id })
          }
        })
        .catch((error) => {
          console.warn('[chat] claude models unavailable', error)
          set({ claudeModels: [] })
        })
        .finally(() => {
          claudeModelsLoading = null
        })
      return claudeModelsLoading
    },

    loadCodexModels: () => {
      if (get().codexModels) return Promise.resolve()
      codexModelsLoading ??= orchestratorCodexModels()
        .then((models) => set({ codexModels: models }))
        .catch((error) => {
          console.warn('[chat] codex models unavailable', error)
          set({ codexModels: [] })
        })
        .finally(() => {
          codexModelsLoading = null
        })
      return codexModelsLoading
    },

    newConversation: (pane) => {
      if (typeof pane === 'string') {
        const current = get().conversations.find((conv) => conv.id === get().gridPanes[pane])
        const id = get().createConversation({
          agent: current?.agent ?? get().draftAgent,
          model: current?.model,
          cwd: current?.cwd ?? '',
          projectId: current?.projectId ?? null,
        })
        get().bindGridPane(pane, id)
        return
      }
      if (pane !== undefined) set({ focusedPane: pane })
      openInFocused(null)
    },

    createConversation: ({ agent, model, cwd, projectId }) => {
      const id = newId()
      const now = Date.now()
      const conv: ChatConversation = {
        id,
        agent,
        title: translate(getLocale(), 'chatMode.new'),
        untitled: true,
        cwd,
        projectId,
        model: model ?? (agent === get().draftAgent ? get().draftModel : DEFAULT_MODEL[agent]),
        permissionMode: get().draftPermissionMode,
        sessionId: null,
        createdAt: now,
        updatedAt: now,
        messages: [],
      }
      set((state) => ({ conversations: [conv, ...state.conversations] }))
      scheduleSave()
      return id
    },

    bindGridPane: (key, conversationId) =>
      set((state) => {
        if (conversationId === null) {
          if (!(key in state.gridPanes)) return state
          const { [key]: _gone, ...gridPanes } = state.gridPanes
          return { gridPanes }
        }
        if (state.gridPanes[key] === conversationId) return state
        return { gridPanes: { ...state.gridPanes, [key]: conversationId } }
      }),

    select: (id) => openInFocused(id),

    focusPane: (pane) => {
      if (get().focusedPane !== pane) set({ focusedPane: pane })
    },

    split: () =>
      set((state) => {
        if (state.panes.length >= MAX_PANES) return state
        return { panes: [...state.panes, null], focusedPane: state.panes.length }
      }),

    closePane: (pane) =>
      set((state) => {
        const focused = state.focusedPane
        if (typeof pane === 'string') return state
        if (state.panes.length <= 1) return state
        const panes = state.panes.filter((_, index) => index !== pane)
        return {
          panes,
          focusedPane:
            typeof focused === 'string'
              ? focused
              : Math.min(focused > pane ? focused - 1 : focused, panes.length - 1),
          errors: {},
        }
      }),

    remove: (id) => {
      const pending = starting.get(id)
      if (pending) pending.cancelled = true
      if (processes.has(id)) {
        detach(id)
        void chatStop(id)
      }
      set((state) => ({
        conversations: state.conversations.filter((conv) => conv.id !== id),
        panes: state.panes.map((pane) => (pane === id ? null : pane)),
        gridPanes: Object.fromEntries(
          Object.entries(state.gridPanes).map(([key, pane]) => [key, pane === id ? null : pane]),
        ),
        live: withoutKey(state.live, id),
        approvals: withoutKey(state.approvals, id),
        queued: withoutKey(state.queued, id),
      }))
      scheduleSave()
    },

    setDraftTarget: (target) => set({ draftTarget: target }),

    setDraftAgent: (agent, model) => {
      writePreference(AGENT_KEY, agent)
      const fallback =
        agent === 'claude'
          ? (get().claudeModels?.find((item) => item.id.includes('opus'))?.id ??
            DEFAULT_MODEL.claude)
          : DEFAULT_MODEL.codex
      set({ draftAgent: agent, draftModel: model ?? fallback, draftEffort: '' })
      if (agent === 'codex') void get().loadCodexModels()
      else void get().loadClaudeModels()
    },

    continueElsewhere: (id, agent, model) => {
      const source = get().conversations.find((conv) => conv.id === id)
      if (!source) return
      const now = Date.now()
      const agentLabel = source.agent === 'codex' ? 'Codex' : 'Claude Code'
      const conv: ChatConversation = {
        id: newId(),
        agent,
        title: source.title,
        cwd: source.cwd,
        projectId: source.projectId,
        model,
        permissionMode: source.permissionMode,
        sessionId: null,
        createdAt: now,
        updatedAt: now,
        messages: [],
        handoff: {
          fromId: source.id,
          fromAgent: source.agent,
          fromTitle: source.title,
          context: handoffContext(source, agentLabel),
        },
      }
      set((state) => ({
        conversations: [conv, ...state.conversations],
        panes: state.panes.map((pane) => (pane === id ? conv.id : pane)),
        gridPanes: Object.fromEntries(
          Object.entries(state.gridPanes).map(([key, pane]) => [key, pane === id ? conv.id : pane]),
        ),
      }))
      if (paneShowing(conv.id) === null) openInFocused(conv.id)
      scheduleSave()
    },

    spinOff: (sourceId, toolId, offer) => {
      const source = get().conversations.find((conv) => conv.id === sourceId)
      const brief = offer.brief.trim()
      if (!source || !brief || source.offers?.[toolId] !== undefined) return null
      const agent = offer.agent ?? source.agent
      const same = agent === source.agent
      const now = Date.now()
      const conv: ChatConversation = {
        id: newId(),
        agent,
        title: offer.title.trim() || titleFromPrompt(brief),
        cwd: source.cwd,
        projectId: source.projectId,
        model: same ? source.model : DEFAULT_MODEL[agent],
        effort: same ? source.effort : undefined,
        permissionMode: source.permissionMode,
        sessionId: null,
        createdAt: now,
        updatedAt: now,
        messages: [],
        handoff: {
          fromId: source.id,
          fromAgent: source.agent,
          fromTitle: source.title,
          context: '',
          delivered: true,
        },
      }
      set((state) => ({
        conversations: [
          conv,
          ...state.conversations.map((item) =>
            item.id === sourceId
              ? { ...item, offers: { ...item.offers, [toolId]: conv.id } }
              : item,
          ),
        ],
      }))
      scheduleSave()
      void deliverTurn(conv.id, brief, [])
      return conv.id
    },

    openBeside: (sourceId, id) =>
      set((state) => {
        const already = state.panes.indexOf(id)
        if (already >= 0) return { focusedPane: already }
        if (state.panes.length < MAX_PANES) {
          return { panes: [...state.panes, id], focusedPane: state.panes.length }
        }
        const slot = state.panes.findIndex((pane) => pane !== sourceId)
        const panes = [...state.panes]
        panes[slot] = id
        return { panes, focusedPane: slot }
      }),

    dismissOffer: (sourceId, toolId) => {
      update(sourceId, (conv, live) => ({
        conv: { ...conv, offers: { ...conv.offers, [toolId]: null } },
        live,
      }))
    },

    setModel: (pane, model) => {
      const id = paneConversation(get(), pane)
      if (!id) {
        set({ draftModel: model, draftEffort: '' })
        return
      }
      const effortBefore = get().conversations.find((conv) => conv.id === id)?.effort
      update(id, (conv, live) => ({ conv: { ...conv, model, effort: undefined }, live }))
      if (effortBefore) return
      void claudeControl(id, { subtype: 'set_model', model }).then((applied) => {
        const running = processes.get(id)
        if (applied && running) running.model = model
      })
    },

    setEffort: (pane, effort) => {
      const id = paneConversation(get(), pane)
      if (!id) {
        set({ draftEffort: effort })
        return
      }
      update(id, (conv, live) => ({ conv: { ...conv, effort: effort || undefined }, live }))
    },

    setPermissionMode: (pane, mode) => {
      const id = paneConversation(get(), pane)
      if (!id) {
        set({ draftPermissionMode: mode })
        return
      }
      update(id, (conv, live) => ({ conv: { ...conv, permissionMode: mode }, live }))
      void claudeControl(id, { subtype: 'set_permission_mode', mode }).then((applied) => {
        const running = processes.get(id)
        if (applied && running) running.permissionMode = mode
      })
    },

    cycleMode: (pane) => {
      const id = paneConversation(get(), pane)
      const current = id
        ? get().conversations.find((conv) => conv.id === id)?.permissionMode
        : get().draftPermissionMode
      const index = PERMISSION_CYCLE.indexOf(current ?? 'acceptEdits')
      get().setPermissionMode(pane, PERMISSION_CYCLE[(index + 1) % PERMISSION_CYCLE.length])
    },

    toggleWide: () => {
      const wide = !get().wide
      writePreference(WIDE_KEY, wide ? '1' : '0')
      set({ wide })
    },

    send: async (pane, text, attachments = []) => {
      const prompt = text.trim()
      if (!prompt) return
      setPaneError(pane, null)
      let id = paneConversation(get(), pane)
      if (!id) {
        const target = get().draftTarget
        if (!target || typeof pane === 'string') return
        id = newId()
        const cwd = 'scratch' in target ? await chatScratchDir(id) : target.cwd
        const now = Date.now()
        const conv: ChatConversation = {
          id,
          agent: get().draftAgent,
          title: titleFromPrompt(prompt),
          cwd,
          projectId: 'scratch' in target ? null : target.projectId,
          model: get().draftModel,
          effort: get().draftEffort || undefined,
          permissionMode: get().draftPermissionMode,
          sessionId: null,
          createdAt: now,
          updatedAt: now,
          messages: [],
        }
        const created = id
        const slot = pane
        set((state) => {
          const panes = [...state.panes]
          panes[slot] = created
          return { conversations: [conv, ...state.conversations], panes }
        })
      }
      if (liveOf(get(), id).busy) {
        const queuedId = id
        set((state) => ({
          queued: {
            ...state.queued,
            [queuedId]: [
              ...(state.queued[queuedId] ?? []),
              { id: `q-${Date.now()}`, text: prompt, attachments },
            ],
          },
        }))
        return
      }
      await deliverTurn(id, prompt, attachments, pane)
    },

    answerApproval: async (conversationId, requestId, answer) => {
      const approval = get().approvals[conversationId]?.find((item) => item.requestId === requestId)
      if (!approval) return
      dropApproval(conversationId, requestId)
      const { decision, message, answers, mode } = answer
      try {
        if (approval.agent === 'codex') {
          if (approval.questions) {
            const result =
              decision === 'deny'
                ? { answers: {} }
                : {
                    answers: Object.fromEntries(
                      Object.entries(answers ?? {}).map(([key, values]) => [
                        key,
                        { answers: values },
                      ]),
                    ),
                  }
            await chatWrite(conversationId, { id: requestId, result })
            return
          }
          const codexDecision =
            decision === 'allow'
              ? 'accept'
              : decision === 'allowSession'
                ? 'acceptForSession'
                : 'decline'
          await chatWrite(conversationId, { id: requestId, result: { decision: codexDecision } })
          return
        }
        const updatedInput = approval.questions
          ? {
              ...approval.input,
              answers: Object.fromEntries(
                Object.entries(answers ?? {}).map(([key, values]) => [key, values.join(', ')]),
              ),
            }
          : approval.input
        const updatedPermissions = mode
          ? [{ type: 'setMode', mode, destination: 'session' }]
          : decision === 'allowSession'
            ? approval.suggestions
            : undefined
        const response =
          decision === 'deny'
            ? { behavior: 'deny', message: message?.trim() || 'The user declined this action.' }
            : {
                behavior: 'allow',
                updatedInput,
                ...(updatedPermissions ? { updatedPermissions } : {}),
              }
        if (mode && decision !== 'deny') {
          const running = processes.get(conversationId)
          if (running) running.permissionMode = mode
          update(conversationId, (conv, live) => ({
            conv: { ...conv, permissionMode: mode },
            live,
          }))
        }
        await chatWrite(conversationId, {
          type: 'control_response',
          response: { subtype: 'success', request_id: requestId, response },
        })
      } catch (error) {
        console.warn('[chat] approval answer failed', error)
      }
    },

    unqueue: (conversationId, queuedId) =>
      set((state) => ({
        queued: {
          ...state.queued,
          [conversationId]: (state.queued[conversationId] ?? []).filter(
            (item) => item.id !== queuedId,
          ),
        },
      })),

    compactCodex: async (conversationId) => {
      const conv = get().conversations.find((item) => item.id === conversationId)
      if (!conv || conv.agent !== 'codex' || liveOf(get(), conversationId).busy) return
      if (!codexLinks.get(conversationId)) await ensureProcess(conv)
      const link = codexLinks.get(conversationId)
      if (!link) return
      const threadId = await link.ready
      link.nextRequest += 1
      const request = link.nextRequest
      const done = new Promise<void>((resolve, reject) =>
        link.waiting.set(request, { resolve, reject }),
      )
      await chatWrite(conversationId, {
        id: request,
        method: 'thread/compact/start',
        params: { threadId },
      })
      await done
    },

    rewind: async (conversationId, messageId) => {
      const conv = get().conversations.find((item) => item.id === conversationId)
      if (!conv || liveOf(get(), conversationId).busy) return null
      const index = conv.messages.findIndex((message) => message.id === messageId)
      const target = conv.messages[index]
      if (index < 0 || target?.role !== 'user') return null
      const kept = conv.messages.slice(0, index)
      if (conv.agent === 'codex') {
        if (!target.turnId) return null
        const link = codexLinks.get(conversationId)
        if (!link) await ensureProcess(conv)
        const ready = codexLinks.get(conversationId)
        if (!ready) return null
        const threadId = await ready.ready
        ready.nextRequest += 1
        const request = ready.nextRequest
        // Trim the UI only once Codex confirms, or the next turn would still see the dropped turns
        const reverted = new Promise<void>((resolve, reject) =>
          ready.waiting.set(request, { resolve, reject }),
        )
        await chatWrite(conversationId, {
          id: request,
          method: 'thread/revert',
          params: { threadId, beforeTurnId: target.turnId },
        })
        await reverted
      } else {
        const previous = [...kept].reverse().find((message) => message.role === 'assistant')
        const resumeAt = previous?.role === 'assistant' ? previous.lastUuid : undefined
        if (kept.length > 0 && !resumeAt) return null
        if (processes.has(conversationId)) {
          detach(conversationId)
          await chatStop(conversationId)
        }
        update(conversationId, (current, live) => ({
          conv: {
            ...current,
            sessionId: kept.length > 0 ? current.sessionId : null,
            resumeAt,
          },
          live,
        }))
      }
      update(conversationId, (current) => ({
        conv: { ...current, messages: kept, context: undefined, updatedAt: Date.now() },
        live: IDLE_LIVE,
      }))
      set((state) => ({ approvals: { ...state.approvals, [conversationId]: [] } }))
      return target.text
    },

    interrupt: async (id) => {
      const live = liveOf(get(), id)
      if (!live.busy) return
      const pending = starting.get(id)
      if (pending) {
        pending.cancelled = true
        update(id, (current, state) => applyProcessExit(current, state, null, Date.now()))
        return
      }
      const conv = get().conversations.find((item) => item.id === id)
      try {
        if (conv?.agent === 'codex') {
          const link = codexLinks.get(id)
          if (!link?.threadId || !live.turnId) throw new Error('no turn to interrupt')
          link.nextRequest += 1
          await chatWrite(id, {
            id: link.nextRequest,
            method: 'turn/interrupt',
            params: { threadId: link.threadId, turnId: live.turnId },
          })
        } else {
          update(id, (conv, state) => ({ conv, live: { ...state, interrupting: true } }))
          await chatInterrupt(id)
        }
      } catch {
        detach(id)
        await chatStop(id)
        update(id, (current, state) => applyProcessExit(current, state, null, Date.now()))
      }
    },

    rename: (id, title) => {
      const next = title.trim()
      if (!next) return
      update(id, (conv, live) => ({ conv: { ...conv, title: next, untitled: undefined }, live }))
    },

    reclaim: (id) =>
      update(id, (conv, live) => ({ conv: { ...conv, openedInTerminalAt: undefined }, live })),

    release: async (id) => {
      if (processes.has(id)) {
        detach(id)
        await chatStop(id)
      }
      update(id, (conv, live) => ({
        conv: { ...conv, openedInTerminalAt: Date.now() },
        live: { ...IDLE_LIVE, stderr: live.stderr },
      }))
    },

    continueSession: async ({ agent, cwd, projectId, sessionId, title }, show = true) => {
      await get().load()
      const existing = get().conversations.find((conv) => conv.sessionId === sessionId)
      if (existing) {
        if (show) openInFocused(existing.id)
        return existing.id
      }
      const id = newId()
      const now = Date.now()
      const base: ChatConversation = {
        id,
        agent,
        title: title?.trim() || sessionId.slice(0, 8),
        cwd,
        projectId,
        model: DEFAULT_MODEL[agent],
        permissionMode: get().draftPermissionMode,
        sessionId,
        createdAt: now,
        updatedAt: now,
        messages: [],
      }
      if (agent === 'codex') {
        set((state) => ({ conversations: [base, ...state.conversations] }))
        if (show) openInFocused(id)
        scheduleSave()
        void ensureProcess(base).catch((error) => console.warn('[chat] codex resume failed', error))
        return id
      }
      let conv = base
      try {
        const lines = await chatSessionHistory(cwd, sessionId)
        conv = { ...base, ...transcriptToMessages(base, lines) }
      } catch (error) {
        console.warn('[chat] session history unavailable', error)
      }
      if (!title) {
        const firstPrompt = conv.messages.find((message) => message.role === 'user')
        if (firstPrompt?.role === 'user')
          conv = { ...conv, title: titleFromPrompt(firstPrompt.text) }
      }
      set((state) => ({ conversations: [conv, ...state.conversations] }))
      if (show) openInFocused(id)
      scheduleSave()
      return id
    },
  }
})

// Opens the session as a new chat pane next to its terminal, never replacing a chat already on screen
export async function openSessionInChat(session: ChatSessionImport) {
  const chats = useChatStore.getState()
  const id = await chats.continueSession(session, false)
  const projects = useProjectsStore.getState()
  const project = projects.projects.find((item) => item.id === session.projectId)
  if (project) {
    if (!project.terminals.some((terminal) => terminal.chatConversationId === id)) {
      const title =
        useChatStore.getState().conversations.find((conv) => conv.id === id)?.title ??
        session.title ??
        ''
      projects.createChatPane(project.id, {
        conversationId: id,
        name: title,
        cwd: session.cwd,
        gridId: session.gridId,
      })
    }
    projects.openProjectWorkspace(project.id)
    useUiStore.getState().setActiveView('workspace')
    return
  }
  useChatStore.getState().openBeside('', id)
  useUiStore.getState().setActiveView('chat')
}

const IDLE_STOP_MS = 3 * 60_000
const idleTimers = new Map<string, ReturnType<typeof setTimeout>>()

function idleAndHidden(state: ChatState, id: string): boolean {
  const shown = state.panes.includes(id) || Object.values(state.gridPanes).includes(id)
  return !shown && !liveOf(state, id).busy && (state.approvals[id]?.length ?? 0) === 0
}

// A chat nobody shows keeps its agent and MCP servers alive; stop it after a while, the next send resumes it
useChatStore.subscribe((state) => {
  for (const [id, timer] of idleTimers) {
    if (!processes.has(id) || !idleAndHidden(state, id)) {
      clearTimeout(timer)
      idleTimers.delete(id)
    }
  }
  for (const id of processes.keys()) {
    if (idleTimers.has(id) || !idleAndHidden(state, id)) continue
    idleTimers.set(
      id,
      setTimeout(() => {
        idleTimers.delete(id)
        if (!processes.has(id) || !idleAndHidden(useChatStore.getState(), id)) return
        detach(id)
        void chatStop(id).catch(() => undefined)
      }, IDLE_STOP_MS),
    )
  }
})
