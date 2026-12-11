import { getCurrentWebview } from '@tauri-apps/api/webview'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import {
  ArrowRightLeft,
  Code2,
  Columns2,
  Download,
  FolderOpen,
  Gauge,
  History,
  MessageSquareDashed,
  MoveHorizontal,
  PanelRight,
  Search,
  SquareTerminal,
  X,
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { usePlannerJobs } from '../../hooks/usePlannerJobs'
import { conversationMarkdown, currentTodos, IDLE_LIVE, modelLabel } from '../../lib/chatStream'
import { saveFile } from '../../lib/dialog'
import { useT } from '../../lib/i18n'
import {
  type ClaudeSessionMeta,
  listClaudeSessions,
  openInFileExplorer,
  openInVscode,
  writeTextFile,
} from '../../lib/tauri'
import type {
  ChatAgent,
  ChatApproval,
  ChatAttachment,
  ChatPermissionMode,
  Project,
} from '../../lib/types'
import {
  type ChatDraftTarget,
  type ChatPaneKey,
  chatPlannerId,
  paneConversation,
  type QueuedMessage,
  useChatStore,
} from '../../stores/chatStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { OrchestrationBadge } from '../OrchestrationBadge'
import { ApprovalCard } from './ApprovalCard'
import {
  attachmentDrafts,
  attachmentsFromFiles,
  attachmentsFromPaths,
  formatBytes,
  MAX_PASTE_BYTES,
  mergeAttachments,
} from './attachments'
import { ChatAgentIcon } from './ChatAgentIcon'
import {
  ChatComposer,
  type ChatFolderOption,
  type MenuOption,
  type SlashCommand,
} from './ChatComposer'
import { chatErrorText } from './chatErrors'
import { ChatFind } from './ChatFind'
import { ChatHistoryMenu } from './ChatHistoryMenu'
import { ChatMediaContext } from './chatLightbox'
import { ChatLightbox } from './ChatMedia'
import {
  agentName,
  agentOptions,
  effortLabel,
  effortLevels,
  effortOptions,
  modelOptions,
  modeOptions,
} from './chatOptions'
import { ChatThread } from './ChatThread'
import { ChatTodos } from './ChatTodos'
import styles from './ChatView.module.css'
import { formatClock, shortPath } from './format'
import { matchOptions } from './slashCommands'

const MAX_PANES = 3
const NO_QUEUE: QueuedMessage[] = []
const NO_APPROVALS: ChatApproval[] = []
// Claude Code answers these with "isn't available in this environment" when run headless
const TERMINAL_ONLY_COMMANDS = new Set([
  'doctor',
  'color',
  'focus',
  'reload-plugins',
  'exit',
  'status',
  'logout',
  'memory',
  'hooks',
  'theme',
  'terminal-setup',
  'ide',
  'release-notes',
  'privacy-settings',
  'diff',
  'copy',
  'branch',
  'btw',
  'plugin',
  'tasks',
  'bashes',
  'feedback',
  'statusline',
  'vim',
])
const NO_HISTORY: string[] = []
const RECENT_SESSIONS = 4
const LIMIT_WARN_AT = 90
const LIMIT_ERROR = /usage limit|rate limit|rate_limit|quota|limit reached|too many requests/i

export type VisibleProject = Project & { path: string }

function targetKey(target: ChatDraftTarget | null): string {
  if (!target) return ''
  return 'scratch' in target ? 'scratch' : target.cwd
}

function sessionWhen(ms: number): string {
  const startOfToday = new Date().setHours(0, 0, 0, 0)
  return ms >= startOfToday
    ? formatClock(ms)
    : new Date(ms).toLocaleDateString([], { day: '2-digit', month: 'short' })
}

const PROMPT_NOISE = /^\s*(<[a-z-]+>|Caveat:)/i

function sessionLabel(session: ClaudeSessionMeta): string | null {
  for (const candidate of [session.title, session.first_user_prompt]) {
    const text = candidate?.trim()
    if (text && !PROMPT_NOISE.test(text)) return text
  }
  return null
}

function useRecentSessions(cwd: string | null, known: Set<string>): ClaudeSessionMeta[] {
  const [sessions, setSessions] = useState<ClaudeSessionMeta[]>([])
  useEffect(() => {
    if (!cwd) {
      setSessions([])
      return
    }
    let cancelled = false
    listClaudeSessions(cwd)
      .then((list) => {
        if (!cancelled) setSessions(list)
      })
      .catch(() => {
        if (!cancelled) setSessions([])
      })
    return () => {
      cancelled = true
    }
  }, [cwd])
  return sessions
    .filter((session) => !known.has(session.id) && sessionLabel(session) !== null)
    .slice(0, RECENT_SESSIONS)
}

function useUsagePercent(agent: ChatAgent): number | null {
  const claude = useUiStore((s) => s.claudeUsage?.five_hour?.utilization ?? null)
  const codex = useUiStore((s) => s.codexUsage?.primary?.used_percent ?? null)
  const value = agent === 'codex' ? codex : claude
  return value === null ? null : Math.round(value)
}

export function ChatPane({
  pane,
  projects,
  embedded = false,
  dragHandle = null,
}: {
  pane: ChatPaneKey
  projects: VisibleProject[]
  dragHandle?: ReactNode
  embedded?: boolean
}) {
  const t = useT()
  const mediaOwner = useId()
  const pushToast = useUiStore((s) => s.pushToast)
  const state = useChatStore(
    useShallow((s) => ({
      id: paneConversation(s, pane),
      paneCount: embedded ? 1 : s.panes.length,
      focused: s.focusedPane === pane,
      conversations: s.conversations,
      live: s.live,
      draftAgent: s.draftAgent,
      claudeModels: s.claudeModels,
      codexModels: s.codexModels,
      draftModel: s.draftModel,
      draftEffort: s.draftEffort,
      draftPermissionMode: s.draftPermissionMode,
      draftTarget: s.draftTarget,
      error: s.errors[pane] ?? null,
      wide: s.wide,
      catalogs: s.catalogs,
      codexSkills: s.codexSkills,
      files: s.fileIndex,
      queued: s.queued,
      approvals: s.approvals,
      composerInsert: s.composerInsert?.pane === pane ? s.composerInsert : null,
    })),
  )
  const actions = useChatStore(
    useShallow((s) => ({
      send: s.send,
      interrupt: s.interrupt,
      setModel: s.setModel,
      setEffort: s.setEffort,
      setPermissionMode: s.setPermissionMode,
      setDraftTarget: s.setDraftTarget,
      setDraftAgent: s.setDraftAgent,
      loadCodexModels: s.loadCodexModels,
      loadClaudeModels: s.loadClaudeModels,
      focusPane: s.focusPane,
      insertIntoComposer: s.insertIntoComposer,
      split: s.split,
      closePane: s.closePane,
      toggleWide: s.toggleWide,
      release: s.release,
      reclaim: s.reclaim,
      rename: s.rename,
      compactCodex: s.compactCodex,
      continueSession: s.continueSession,
      continueElsewhere: s.continueElsewhere,
      select: s.select,
      newConversation: s.newConversation,
      loadCatalog: s.loadCatalog,
      loadCodexSkills: s.loadCodexSkills,
      loadFiles: s.loadFiles,
      unqueue: s.unqueue,
      answerApproval: s.answerApproval,
      rewind: s.rewind,
      cycleMode: s.cycleMode,
    })),
  )
  const rootRef = useRef<HTMLDivElement | null>(null)
  const threadRef = useRef<HTMLElement | null>(null)
  const [historyRequest, setHistoryRequest] = useState(0)
  const [findOpen, setFindOpen] = useState(false)
  const sidebarVisible = useProjectsStore((s) => s.preferences.rightSidebarVisible)
  const sidebarMode = useUiStore((s) => s.rightSidebarMode)
  const toolsOpen = sidebarVisible && sidebarMode === 'chat'
  const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const attachmentsRef = useRef(attachments)
  attachmentsRef.current = attachments
  const [dropping, setDropping] = useState(false)

  const conv = state.conversations.find((item) => item.id === state.id) ?? null
  const live = (conv && state.live[conv.id]) || IDLE_LIVE
  const convId = conv?.id ?? null
  const plannerIds = useMemo(() => (convId ? [chatPlannerId(convId)] : []), [convId])
  const plannerActivity = usePlannerJobs(plannerIds)
  const agent = conv?.agent ?? state.draftAgent
  const otherAgent: ChatAgent = agent === 'claude' ? 'codex' : 'claude'
  const currentModel = conv?.model ?? state.draftModel
  const usage = useUsagePercent(agent)
  const approvals = (conv && state.approvals[conv.id]) || NO_APPROVALS
  const { loadCodexModels, loadClaudeModels, loadCatalog, loadCodexSkills, loadFiles } = actions
  const workCwd =
    conv?.cwd ??
    (state.draftTarget && !('scratch' in state.draftTarget) ? state.draftTarget.cwd : '')
  const catalog = agent === 'claude' ? state.catalogs[workCwd] : undefined
  const messages = conv?.messages
  const history = useMemo(
    () =>
      messages
        ? messages.flatMap((message) => (message.role === 'user' ? [message.text] : []))
        : NO_HISTORY,
    [messages],
  )
  const todos = useMemo(() => (conv ? currentTodos(conv) : []), [conv])
  const showTodos =
    todos.length > 0 && (live.busy || todos.some((todo) => todo.status !== 'completed'))

  const needFiles = useCallback(() => void loadFiles(workCwd), [loadFiles, workCwd])

  useEffect(() => {
    if (agent === 'claude') void loadCatalog(workCwd)
    else void loadCodexSkills()
  }, [agent, workCwd, loadCatalog, loadCodexSkills])

  useEffect(() => {
    void loadClaudeModels()
    void loadCodexModels()
  }, [loadClaudeModels, loadCodexModels])

  useEffect(() => {
    const key = conv?.id ?? ''
    setAttachments(attachmentDrafts.get(key) ?? [])
    return () => {
      if (attachmentsRef.current.length > 0) attachmentDrafts.set(key, attachmentsRef.current)
      else attachmentDrafts.delete(key)
    }
  }, [conv?.id])

  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | undefined
    const isOverPane = (position: { x: number; y: number }) => {
      const dpr = window.devicePixelRatio || 1
      const element = document.elementFromPoint(position.x / dpr, position.y / dpr)
      return Boolean(element && rootRef.current?.contains(element))
    }
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload
        if (payload.type === 'enter' || payload.type === 'over') {
          setDropping(isOverPane(payload.position))
        } else if (payload.type === 'leave') {
          setDropping(false)
        } else {
          setDropping(false)
          if (isOverPane(payload.position) && payload.paths.length > 0) {
            void attachmentsFromPaths(payload.paths).then((added) =>
              setAttachments((current) => mergeAttachments(current, added)),
            )
          }
        }
      })
      .then((dispose) => {
        if (disposed) dispose()
        else unlisten = dispose
      })
      .catch(() => undefined)
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  const project = conv?.projectId ? projects.find((item) => item.id === conv.projectId) : undefined
  const knownSessions = new Set(
    state.conversations.map((item) => item.sessionId).filter((id): id is string => Boolean(id)),
  )
  const draftCwd =
    !conv && agent === 'claude' && state.draftTarget && !('scratch' in state.draftTarget)
      ? state.draftTarget.cwd
      : null
  const recent = useRecentSessions(draftCwd, knownSessions)

  const defaultModelFor = (target: ChatAgent) =>
    target === 'claude'
      ? (state.claudeModels?.find((model) => model.id.includes('opus'))?.id ?? 'opus')
      : ''

  const continueIn = (target: ChatAgent, model = defaultModelFor(target)) => {
    if (conv) actions.continueElsewhere(conv.id, target, model)
  }

  const lastReply = conv?.messages[conv.messages.length - 1]
  const hitLimit =
    lastReply?.role === 'assistant' && Boolean(lastReply.error && LIMIT_ERROR.test(lastReply.error))
  const showLimitBanner =
    conv !== null &&
    conv.messages.length > 0 &&
    (hitLimit || (usage !== null && usage >= LIMIT_WARN_AT))

  const folderOptions: ChatFolderOption[] = [
    ...projects.map((item) => ({
      key: item.path,
      label: item.name,
      hint: shortPath(item.path),
      select: () => actions.setDraftTarget({ cwd: item.path, projectId: item.id }),
    })),
    {
      key: 'scratch',
      label: t('chatMode.noProject'),
      hint: t('chatMode.noProjectHint'),
      select: () => actions.setDraftTarget({ scratch: true }),
    },
  ]
  const draftFolder = folderOptions.find((option) => option.key === targetKey(state.draftTarget))

  const models = modelOptions(t, agent, state.claudeModels, state.codexModels, currentModel)
  const modelName =
    models.find((option) => option.value === currentModel)?.label ??
    (modelLabel(currentModel) || agentName(t, agent))

  const pickModel = (model: string) => {
    if (conv) actions.setModel(pane, model)
    else actions.setDraftAgent(agent, model)
  }

  const attachFromDialog = async () => {
    const picked = await openDialog({ multiple: true, directory: false })
    if (!picked) return
    const paths = Array.isArray(picked) ? picked : [picked]
    const added = await attachmentsFromPaths(paths)
    setAttachments((current) => mergeAttachments(current, added))
  }

  const openInTerminal = async () => {
    if (!conv?.sessionId || !conv.projectId) return
    const projectsState = useProjectsStore.getState()
    const created = projectsState.createTerminal(conv.projectId, {
      name: conv.title.slice(0, 32),
      cwd: conv.cwd,
      firstTab: { type: conv.agent, cwd: conv.cwd },
    })
    projectsState.setSubTabSessionId(
      conv.projectId,
      created.id,
      created.activeTabId,
      conv.sessionId,
    )
    projectsState.setActiveProject(conv.projectId)
    await actions.release(conv.id)
    const ui = useUiStore.getState()
    ui.setLeftSidebarTab('projects')
    ui.setActiveView('workspace')
  }

  const signIn = () => {
    const projectsState = useProjectsStore.getState()
    const projectId = conv?.projectId ?? projectsState.activeProjectId
    if (!conv || !projectId) return
    projectsState.createTerminal(projectId, {
      name: t('chatMode.signIn', { agent: agentName(t, conv.agent) }).slice(0, 32),
      cwd: conv.cwd,
      firstTab: { type: conv.agent, cwd: conv.cwd },
    })
    projectsState.setActiveProject(projectId)
    const ui = useUiStore.getState()
    ui.setLeftSidebarTab('projects')
    ui.setActiveView('workspace')
  }

  const rewindTo = async (messageId: string) => {
    if (!conv) return
    const text = await actions.rewind(conv.id, messageId).catch((error) => {
      pushToast({
        title: t('chatMode.rewindFailed'),
        body: chatErrorText(t, String(error.message ?? error), conv.agent),
      })
      return null
    })
    if (text === null) return
    actions.focusPane(pane)
    actions.insertIntoComposer(text)
  }

  const retryLast = () => {
    const prompt = [...(conv?.messages ?? [])].reverse().find((message) => message.role === 'user')
    if (!conv || live.busy || prompt?.role !== 'user') return
    void actions.send(pane, prompt.text, prompt.attachments ?? [])
  }

  const exportMarkdown = async () => {
    if (!conv) return
    const safeTitle =
      conv.title
        .replace(/[^\p{L}\p{N} _-]+/gu, '')
        .trim()
        .slice(0, 60) || 'chat'
    const path = await saveFile({
      title: t('chatMode.export'),
      defaultPath: `${safeTitle}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    })
    if (!path) return
    const markdown = conversationMarkdown(conv, {
      user: t('chatMode.you'),
      agent: agentName(t, conv.agent),
    })
    await writeTextFile(path, markdown).catch((error) =>
      console.warn('[chat] export failed', error),
    )
  }

  const openTools = () => {
    useUiStore.getState().setRightSidebarMode('chat')
    useProjectsStore.getState().setPreferences({ rightSidebarVisible: true })
  }

  const runOption = (
    command: string,
    options: MenuOption[],
    value: string,
    apply: (v: string) => void,
  ) => {
    const needle = value.trim().toLowerCase()
    if (!needle) return
    const exact = options.find(
      (option) => option.value.toLowerCase() === needle || option.label.toLowerCase() === needle,
    )
    const matches = matchOptions(options, value)
    const picked = exact ?? (matches.length === 1 ? matches[0] : undefined)
    if (picked) apply(picked.value)
    else
      pushToast({ title: t('chatMode.slash.noMatch', { command, value: value.trim() }), body: '' })
  }

  const compactCodex = () => {
    if (!conv) return
    void actions.compactCodex(conv.id).catch((error) =>
      pushToast({
        title: t('chatMode.slash.compact'),
        body: chatErrorText(t, String(error?.message ?? error), conv.agent),
      }),
    )
  }

  const lastUserMessage = [...(conv?.messages ?? [])]
    .reverse()
    .find((message) => message.role === 'user')

  const toggleTools = () => {
    const ui = useUiStore.getState()
    const { setPreferences } = useProjectsStore.getState()
    if (toolsOpen) {
      setPreferences({ rightSidebarVisible: false })
      return
    }
    ui.setRightSidebarMode('chat')
    setPreferences({ rightSidebarVisible: true })
  }

  const openFolder = (opener: (path: string) => Promise<void>) => {
    if (workCwd) void opener(workCwd).catch((error) => console.warn('[chat] open failed', error))
  }

  const levels = effortLevels(
    agent,
    currentModel,
    catalog && typeof catalog === 'object' ? catalog : null,
    state.codexModels,
  )
  const modes = modeOptions(t, agent)
  const effortChoices = effortOptions(t, levels)
  const localCommands: SlashCommand[] = [
    {
      name: 'new',
      description: t('chatMode.slash.new'),
      run: () => actions.newConversation(pane),
    },
    {
      name: 'clear',
      aliases: ['reset'],
      description: t('chatMode.slash.clear'),
      run: () => actions.newConversation(pane),
    },
    {
      name: 'model',
      description: t('chatMode.slash.model'),
      options: models,
      run: (value) => runOption('model', models, value, pickModel),
    },
    ...(effortChoices.length > 0
      ? [
          {
            name: 'effort',
            description: t('chatMode.slash.effort'),
            options: effortChoices,
            run: (value: string) =>
              runOption('effort', effortChoices, value, (level) => actions.setEffort(pane, level)),
          },
        ]
      : []),
    {
      name: 'permissions',
      aliases: agent === 'codex' ? ['approvals', 'mode'] : ['mode'],
      description: t('chatMode.slash.permissions'),
      options: modes,
      run: (value) =>
        runOption('permissions', modes, value, (mode) =>
          actions.setPermissionMode(pane, mode as ChatPermissionMode),
        ),
    },
    {
      name: 'plan',
      description: t('chatMode.slash.plan'),
      run: () => actions.setPermissionMode(pane, 'plan'),
    },
    {
      name: 'mcp',
      aliases: ['agents', 'skills', 'help'],
      description: t('chatMode.slash.tools'),
      run: () => openTools(),
    },
    ...(typeof pane === 'string'
      ? [
          {
            name: 'resume',
            description: t('chatMode.slash.resume'),
            run: () => setHistoryRequest((value) => value + 1),
          },
        ]
      : []),
    ...(conv
      ? [
          {
            name: 'rename',
            description: t('chatMode.slash.rename'),
            hint: t('chatMode.slash.renameHint'),
            run: (value: string) => {
              if (value.trim()) actions.rename(conv.id, value)
            },
          },
        ]
      : []),
    ...(conv && conv.messages.length > 0
      ? [
          {
            name: 'export',
            description: t('chatMode.slash.export'),
            run: () => void exportMarkdown(),
          },
        ]
      : []),
    ...(lastUserMessage && !live.busy
      ? [
          {
            name: 'rewind',
            description: t('chatMode.slash.rewind'),
            run: () => void rewindTo(lastUserMessage.id),
          },
        ]
      : []),
    ...(conv && agent === 'codex' && conv.sessionId
      ? [
          {
            name: 'compact',
            description: t('chatMode.slash.compact'),
            run: () => compactCodex(),
          },
        ]
      : []),
    ...((conv?.projectId ?? useProjectsStore.getState().activeProjectId)
      ? [
          {
            name: 'login',
            description: t('chatMode.slash.login', { agent: agentName(t, agent) }),
            run: () => signIn(),
          },
        ]
      : []),
    ...(workCwd
      ? [
          {
            name: 'code',
            description: t('chatMode.slash.code'),
            run: () => openFolder(openInVscode),
          },
          {
            name: 'folder',
            description: t('chatMode.slash.folder'),
            run: () => openFolder(openInFileExplorer),
          },
        ]
      : []),
    ...(conv?.sessionId && conv.projectId
      ? [
          {
            name: 'terminal',
            description: t('chatMode.openInTerminal'),
            run: () => void openInTerminal(),
          },
        ]
      : []),
  ]
  const localNames = new Set(
    localCommands.flatMap((command) => [command.name, ...(command.aliases ?? [])]),
  )
  const agentCommands: SlashCommand[] =
    catalog && typeof catalog === 'object'
      ? catalog.commands
          .filter(
            (command) =>
              !TERMINAL_ONLY_COMMANDS.has(command.name) &&
              !localNames.has(command.name) &&
              !command.name.startsWith('_'),
          )
          .map((command) => ({
            name: command.name,
            description: command.description,
            hint: command.argumentHint || undefined,
          }))
      : []
  const codexCommands: SlashCommand[] =
    agent === 'codex'
      ? (state.codexSkills ?? []).map((skill) => ({
          name: skill.name,
          description: skill.description,
          insert: `$${skill.name} `,
        }))
      : []
  const commands = [...localCommands, ...agentCommands, ...codexCommands]
  const currentEffort = conv ? (conv.effort ?? '') : state.draftEffort

  const headActions = (
    <span className={styles.headActions}>
      {typeof pane === 'string' ? (
        <ChatHistoryMenu
          openRequest={historyRequest}
          pane={pane}
          conversationId={conv?.id ?? null}
          projectId={conv?.projectId ?? null}
        />
      ) : null}
      {conv && conv.messages.length > 0 ? (
        <button
          type="button"
          className={styles.iconBtn}
          disabled={live.busy}
          onClick={() => continueIn(otherAgent)}
          title={t('chatMode.continueIn', { agent: agentName(t, otherAgent) })}
          aria-label={t('chatMode.continueIn', { agent: agentName(t, otherAgent) })}
        >
          <ArrowRightLeft size={14} />
        </button>
      ) : null}
      {conv && conv.messages.length > 0 ? (
        <button
          type="button"
          className={styles.iconBtn}
          aria-pressed={findOpen}
          onClick={() => setFindOpen(!findOpen)}
          title={t('chatMode.find.open')}
          aria-label={t('chatMode.find.open')}
        >
          <Search size={14} />
        </button>
      ) : null}
      {conv && conv.messages.length > 0 ? (
        <button
          type="button"
          className={styles.iconBtn}
          onClick={() => void exportMarkdown()}
          title={t('chatMode.export')}
          aria-label={t('chatMode.export')}
        >
          <Download size={14} />
        </button>
      ) : null}
      {workCwd ? (
        <button
          type="button"
          className={styles.iconBtn}
          onClick={() => openFolder(openInVscode)}
          title={t('chatMode.slash.code')}
          aria-label={t('chatMode.slash.code')}
        >
          <Code2 size={14} />
        </button>
      ) : null}
      {conv?.sessionId ? (
        <button
          type="button"
          className={styles.iconBtn}
          disabled={!conv.projectId || live.busy}
          onClick={() => void openInTerminal()}
          title={
            conv.projectId ? t('chatMode.openInTerminal') : t('chatMode.openInTerminalNoProject')
          }
          aria-label={t('chatMode.openInTerminal')}
        >
          <SquareTerminal size={14} />
        </button>
      ) : null}
      <button
        type="button"
        className={`${styles.iconBtn} ${toolsOpen ? styles.iconBtnOn : ''}`}
        onClick={toggleTools}
        title={t('chatMode.tools.title')}
        aria-label={t('chatMode.tools.title')}
        aria-pressed={toolsOpen}
      >
        <PanelRight size={14} />
      </button>
      {embedded ? null : (
        <button
          type="button"
          className={`${styles.iconBtn} ${state.wide ? styles.iconBtnOn : ''}`}
          onClick={actions.toggleWide}
          title={state.wide ? t('chatMode.width.narrow') : t('chatMode.width.wide')}
          aria-label={state.wide ? t('chatMode.width.narrow') : t('chatMode.width.wide')}
          aria-pressed={state.wide}
        >
          <MoveHorizontal size={14} />
        </button>
      )}
      {!embedded && state.paneCount < MAX_PANES ? (
        <button
          type="button"
          className={styles.iconBtn}
          onClick={actions.split}
          title={t('chatMode.split')}
          aria-label={t('chatMode.split')}
        >
          <Columns2 size={14} />
        </button>
      ) : null}
      {state.paneCount > 1 ? (
        <button
          type="button"
          className={styles.iconBtn}
          onClick={() => actions.closePane(pane)}
          title={t('chatMode.closePane')}
          aria-label={t('chatMode.closePane')}
        >
          <X size={14} />
        </button>
      ) : null}
    </span>
  )

  const composer = (
    <ChatComposer
      busy={live.busy}
      canSend={conv ? !conv.openedInTerminalAt : state.draftTarget !== null}
      agentMenu={
        conv
          ? null
          : {
              label: agentName(t, agent),
              icon: <ChatAgentIcon agent={agent} size={14} />,
              sections: [{ heading: t('chatMode.agent.heading'), options: agentOptions(t) }],
              value: agent,
              onSelect: (value) => actions.setDraftAgent(value as ChatAgent),
            }
      }
      commands={commands}
      files={workCwd ? (state.files[workCwd]?.files ?? null) : []}
      onNeedFiles={needFiles}
      queued={conv ? (state.queued[conv.id] ?? NO_QUEUE) : NO_QUEUE}
      context={conv?.context ?? null}
      onCompact={
        conv && conv.sessionId
          ? conv.agent === 'claude'
            ? () => void actions.send(pane, '/compact')
            : compactCodex
          : null
      }
      onUnqueue={(queuedId) => {
        if (conv) actions.unqueue(conv.id, queuedId)
      }}
      insertRequest={state.composerInsert}
      effortMenu={
        levels.length > 0
          ? {
              label: currentEffort ? effortLabel(t, currentEffort) : t('chatMode.effort.label'),
              icon: <Gauge size={13} />,
              sections: [
                { heading: t('chatMode.effort.heading'), options: effortOptions(t, levels) },
              ],
              value: currentEffort,
              onSelect: (value) => actions.setEffort(pane, value),
            }
          : null
      }
      modelMenu={{
        label: modelName,
        icon: conv ? <ChatAgentIcon agent={agent} size={14} /> : undefined,
        sections: [{ heading: t('chatMode.model.heading'), options: models }],
        value: currentModel,
        onSelect: pickModel,
      }}
      permissionMode={conv?.permissionMode ?? state.draftPermissionMode}
      modes={modes}
      folder={
        conv
          ? { key: conv.cwd, label: shortPath(conv.cwd) }
          : draftFolder
            ? {
                key: draftFolder.key,
                label: draftFolder.key === 'scratch' ? draftFolder.label : draftFolder.hint,
              }
            : null
      }
      folderOptions={conv ? null : folderOptions}
      attachments={attachments}
      dropping={dropping}
      onAttach={() => void attachFromDialog()}
      onPasteFiles={(files) => {
        const fitting = files.filter((file) => file.size <= MAX_PASTE_BYTES)
        for (const file of files.filter((item) => item.size > MAX_PASTE_BYTES)) {
          pushToast({
            title: t('chatMode.attach.tooLarge', {
              name: file.name || t('chatMode.media.image'),
              limit: formatBytes(MAX_PASTE_BYTES),
            }),
            body: '',
          })
        }
        if (fitting.length === 0) return
        void attachmentsFromFiles(fitting)
          .then((added) => setAttachments((current) => mergeAttachments(current, added)))
          .catch((error) => pushToast({ title: t('chatMode.attach.failed'), body: String(error) }))
      }}
      onRemoveAttachment={(path) =>
        setAttachments((current) => current.filter((item) => item.path !== path))
      }
      onSend={(text) => {
        const sending = attachments
        setAttachments([])
        void actions.send(pane, text, sending)
      }}
      onStop={() => conv && void actions.interrupt(conv.id)}
      onPermissionMode={(mode) => actions.setPermissionMode(pane, mode)}
      onCycleMode={() => actions.cycleMode(pane)}
      history={history}
      autoFocusKey={`${pane}:${conv?.id ?? 'draft'}`}
      autoFocus={state.focused}
    />
  )

  const errorBanner = state.error ? (
    <div className={styles.banner} role="alert">
      {chatErrorText(t, state.error, agent)}
    </div>
  ) : null

  const limitBanner = showLimitBanner ? (
    <div className={styles.limitBanner}>
      <span>
        {hitLimit
          ? t('chatMode.limit.reached', { agent: agentName(t, agent) })
          : t('chatMode.limit.near', { agent: agentName(t, agent), percent: usage ?? 0 })}
      </span>
      <span className={styles.spacer} />
      <button type="button" className={styles.bannerBtn} onClick={() => continueIn(otherAgent)}>
        <ChatAgentIcon agent={otherAgent} size={13} />
        {t('chatMode.continueIn', { agent: agentName(t, otherAgent) })}
      </button>
    </div>
  ) : null

  const rootClass = [
    styles.main,
    embedded ? styles.embedded : '',
    state.wide && !embedded ? styles.wide : '',
    state.paneCount > 1 && state.focused ? styles.paneFocused : '',
  ].join(' ')

  if (!conv) {
    return (
      <div ref={rootRef} className={rootClass} onMouseDown={() => actions.focusPane(pane)}>
        <ChatMediaContext.Provider value={{ owner: mediaOwner, cwd: '' }}>
          <ChatLightbox owner={mediaOwner} />
          <div className={styles.chatHead}>
            {dragHandle}
            <h1>{t('chatMode.new')}</h1>
            <span className={styles.spacer} />
            {headActions}
          </div>
          <section className={styles.empty}>
            <div className={styles.emptyBox}>
              <h2>{t('chatMode.empty.title')}</h2>
              <p className={styles.emptySub}>
                {t('chatMode.empty.subtitle', { agent: agentName(t, agent) })}
              </p>
              {errorBanner}
              {composer}
              <div className={styles.starts}>
                {folderOptions.slice(-4).map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    className={`${styles.start} ${option.key === draftFolder?.key ? styles.startOn : ''}`}
                    onClick={option.select}
                  >
                    {option.key === 'scratch' ? (
                      <MessageSquareDashed size={14} />
                    ) : (
                      <FolderOpen size={14} />
                    )}
                    <span>
                      {option.label}
                      <span className={styles.startHint}>{option.hint}</span>
                    </span>
                  </button>
                ))}
              </div>
              {recent.length > 0 && state.draftTarget && !('scratch' in state.draftTarget) ? (
                <div className={styles.recent}>
                  <div className={styles.recentHead}>{t('chatMode.recent.heading')}</div>
                  {recent.map((session) => (
                    <button
                      key={session.id}
                      type="button"
                      className={styles.recentRow}
                      onClick={() => {
                        const target = state.draftTarget
                        if (!target || 'scratch' in target) return
                        void actions.continueSession({
                          agent: 'claude',
                          cwd: target.cwd,
                          projectId: target.projectId,
                          sessionId: session.id,
                          title: sessionLabel(session) ?? undefined,
                        })
                      }}
                    >
                      <History size={13} />
                      <span className={styles.recentTitle}>{sessionLabel(session)}</span>
                      <span className={styles.recentWhen}>
                        {sessionWhen(session.modified_at_ms)}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </section>
        </ChatMediaContext.Provider>
      </div>
    )
  }

  return (
    <div
      ref={rootRef}
      className={rootClass}
      onMouseDown={() => actions.focusPane(pane)}
      onKeyDown={(event) => {
        if (
          (event.ctrlKey || event.metaKey) &&
          !event.shiftKey &&
          event.key.toLowerCase() === 'f'
        ) {
          event.preventDefault()
          event.stopPropagation()
          setFindOpen(true)
        }
      }}
    >
      <ChatMediaContext.Provider value={{ owner: mediaOwner, cwd: conv.cwd }}>
        <ChatLightbox owner={mediaOwner} />
        <div className={styles.chatHead}>
          {dragHandle}
          <ChatAgentIcon agent={conv.agent} size={16} />
          <h1
            title={t('chatMode.renameTitle')}
            onDoubleClick={() => {
              const name = window.prompt(t('chatMode.renameTitle'), conv.title)
              if (name) actions.rename(conv.id, name)
            }}
          >
            {conv.title}
          </h1>
          {embedded ? null : (
            <span className={styles.meta}>
              <span
                className={styles.pdot}
                style={{ background: project?.color || 'var(--fg-faint)' }}
              />
              {project ? project.name : t('chatMode.noProject')}
            </span>
          )}
          <span className={styles.spacer} />
          {headActions}
        </div>
        {findOpen ? (
          <ChatFind
            threadRef={threadRef}
            contentKey={`${conv.id}:${conv.messages.length}:${live.busy}`}
            onClose={() => setFindOpen(false)}
          />
        ) : null}
        <ChatThread
          elementRef={threadRef}
          conv={conv}
          live={live}
          onOpenSource={(id) => actions.select(id)}
          onRetry={retryLast}
          onEdit={(text) => {
            actions.focusPane(pane)
            actions.insertIntoComposer(text)
          }}
          onRewind={(messageId) => void rewindTo(messageId)}
          onSignIn={signIn}
        />
        <div className={styles.dock}>
          <div className={styles.dockCol}>
            {conv.openedInTerminalAt ? (
              <div className={styles.note}>
                <span>{t('chatMode.inTerminal')}</span>
                <button
                  type="button"
                  className={styles.bannerBtn}
                  onClick={() => actions.reclaim(conv.id)}
                >
                  {t('chatMode.continueHere')}
                </button>
              </div>
            ) : null}
            {limitBanner}
            {errorBanner}
            <OrchestrationBadge
              activity={plannerActivity}
              plannerIds={plannerIds}
              terminalId={typeof pane === 'string' ? pane : ''}
              variant="card"
            />
            {showTodos ? <ChatTodos todos={todos} /> : null}
            {approvals.length > 0 ? (
              <ApprovalCard
                key={String(approvals[0].requestId)}
                approval={approvals[0]}
                waiting={approvals.length - 1}
                cwd={conv.cwd}
                onAnswer={(answer) =>
                  void actions.answerApproval(conv.id, approvals[0].requestId, answer)
                }
              />
            ) : null}
            {composer}
          </div>
        </div>
      </ChatMediaContext.Provider>
    </div>
  )
}
