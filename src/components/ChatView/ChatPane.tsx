import { Gauge } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'

import { usePlannerJobs } from '../../hooks/usePlannerJobs'
import { isShellInput } from '../../lib/chat/chatShell'
import { conversationMarkdown, currentTodos } from '../../lib/chat/chatStream'
import { useT } from '../../lib/i18n'
import { saveFile } from '../../lib/platform/dialog'
import { writeTextFile } from '../../lib/tauri'
import type { ChatAgent, Project } from '../../lib/types'
import { type ChatPaneKey, chatPlannerId } from '../../stores/chatStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { ApprovalCard } from './ApprovalCard'
import { attachmentsFromFiles, formatBytes, MAX_PASTE_BYTES, mergeAttachments } from './attachments'
import { ChatAgentIcon } from './ChatAgentIcon'
import { ChatComposer, type ChatFolderOption } from './ChatComposer'
import { ChatErrorBanner } from './ChatErrorBanner'
import { chatErrorText } from './chatErrors'
import { ChatFind } from './ChatFind'
import { ChatMediaContext } from './chatLightbox'
import { ChatMcpCard } from './ChatMcpCard'
import { ChatLightbox } from './ChatMedia'
import {
  agentName,
  agentOptions,
  effortLabel,
  effortLevels,
  effortOptions,
  modelName,
  modelSections,
  modeOptions,
} from './chatOptions'
import { targetKey } from './chatPane.helpers'
import styles from './ChatPane.module.css'
import { chatPaneCommands } from './chatPaneCommands'
import { ChatPaneDraft } from './ChatPaneDraft'
import { ChatPaneHeadActions } from './ChatPaneHeadActions'
import { ChatPinnedOrchestration } from './ChatPinnedOrchestration'
import { chatTerminalActions } from './chatTerminalActions'
import { ChatThread } from './ChatThread'
import { ChatTodos } from './ChatTodos'
import chatViewStyles from './ChatView.module.css'
import { shortPath } from './format'
import { useChatPaneAttachments } from './useChatPaneAttachments'
import { useChatPaneActions, useChatPaneState } from './useChatPaneStore'
import { useRecentSessions } from './useRecentSessions'
import { useStableHandlers } from './useStableHandlers'
import { useUsagePercent } from './useUsagePercent'

const NO_HISTORY: string[] = []
const LIMIT_WARN_AT = 90
const LIMIT_ERROR = /usage limit|rate limit|rate_limit|quota|limit reached|too many requests/i

export type VisibleProject = Project & { path: string }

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
  const state = useChatPaneState(pane, embedded)
  const actions = useChatPaneActions()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const threadRef = useRef<HTMLElement | null>(null)
  const [historyRequest, setHistoryRequest] = useState(0)
  const [findOpen, setFindOpen] = useState(false)
  const [mcpOpen, setMcpOpen] = useState(false)
  const sidebarVisible = useProjectsStore((s) => s.preferences.rightSidebarVisible)
  const sidebarMode = useUiStore((s) => s.rightSidebarMode)
  const toolsOpen = sidebarVisible && sidebarMode === 'chat'

  const { conv, live, approvals } = state
  const convId = conv?.id ?? null
  const plannerIds = useMemo(() => (convId ? [chatPlannerId(convId)] : []), [convId])
  const plannerActivity = usePlannerJobs(plannerIds)
  const agent = conv?.agent ?? state.draftAgent
  const otherAgent: ChatAgent = agent === 'claude' ? 'codex' : 'claude'
  const currentModel = conv?.model ?? state.draftModel
  const usage = useUsagePercent(agent)
  const { loadCodexModels, loadClaudeModels, loadOpenCodeModels } = actions
  const { loadCatalog, loadCodexSkills, loadFiles } = actions
  const refreshOpenCode = () => actions.refreshOpenCodeModels(conv?.cwd)
  const loadModels = {
    claude: loadClaudeModels,
    codex: loadCodexModels,
    opencode: refreshOpenCode,
  }[agent]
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
    else if (agent === 'codex') void loadCodexSkills()
  }, [agent, workCwd, loadCatalog, loadCodexSkills])

  useEffect(() => {
    void loadClaudeModels()
    void loadCodexModels()
  }, [loadClaudeModels, loadCodexModels])

  useEffect(() => {
    if (agent === 'opencode') void loadOpenCodeModels()
  }, [agent, loadOpenCodeModels])

  const { attachments, setAttachments, dropping, attachFromDialog } = useChatPaneAttachments(
    conv,
    rootRef,
  )

  const project = conv?.projectId ? projects.find((item) => item.id === conv.projectId) : undefined
  const draftCwd =
    !conv && agent === 'claude' && state.draftTarget && !('scratch' in state.draftTarget)
      ? state.draftTarget.cwd
      : null
  const recent = useRecentSessions(draftCwd, state.knownSessions)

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

  const modelGroups = modelSections(t, agent, state, currentModel)
  const models = modelGroups.flatMap((section) => section.options)
  const modelGroup = modelGroups.find(({ options }) =>
    options.some(({ value }) => value === currentModel),
  )

  const pickModel = (model: string) => {
    if (conv) actions.setModel(pane, model)
    else actions.setDraftAgent(agent, model)
  }

  const { openInTerminal, runInTerminal, signIn } = chatTerminalActions({
    t,
    agent,
    conv,
    workCwd,
    release: actions.release,
  })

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

  const threadHandlers = useStableHandlers({
    onOpenSource: (id: string) => actions.select(id),
    onRetry: retryLast,
    onEdit: (text: string) => {
      actions.focusPane(pane)
      actions.insertIntoComposer(text)
    },
    onRewind: (messageId: string) => void rewindTo(messageId),
    onSignIn: signIn,
  })
  const mediaCwd = conv?.cwd ?? ''
  const media = useMemo(() => ({ owner: mediaOwner, cwd: mediaCwd }), [mediaOwner, mediaCwd])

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

  const compactCodex = () => {
    if (!conv) return
    void actions.compactCodex(conv.id).catch((error) =>
      pushToast({
        title: t('chatMode.slash.compact'),
        body: chatErrorText(t, String(error?.message ?? error), conv.agent),
      }),
    )
  }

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
    state.openCodeEfforts,
  )
  const modes = modeOptions(t, agent)
  const effortChoices = effortOptions(t, levels)
  const commands = chatPaneCommands({
    t,
    pane,
    agent,
    conv,
    live,
    state,
    actions,
    catalog,
    workCwd,
    models,
    modes,
    effortChoices,
    pickModel,
    pushToast,
    setMcpOpen,
    setHistoryRequest,
    exportMarkdown,
    rewindTo,
    compactCodex,
    signIn,
    openFolder,
    openInTerminal,
    runInTerminal,
  })
  const currentEffort = conv ? (conv.effort ?? '') : state.draftEffort

  const headActions = (
    <ChatPaneHeadActions
      pane={pane}
      embedded={embedded}
      conv={conv}
      live={live}
      state={state}
      actions={actions}
      historyRequest={historyRequest}
      findOpen={findOpen}
      setFindOpen={setFindOpen}
      continueIn={continueIn}
      otherAgent={otherAgent}
      exportMarkdown={exportMarkdown}
      workCwd={workCwd}
      openFolder={openFolder}
      openInTerminal={openInTerminal}
      toolsOpen={toolsOpen}
      toggleTools={toggleTools}
    />
  )

  const lastMessage = conv?.messages.at(-1)
  const shellRunning = lastMessage?.role === 'user' && lastMessage.shell?.status === 'running'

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
      queued={state.queued}
      context={conv?.context ?? null}
      onCompact={
        conv && conv.sessionId
          ? conv.agent === 'codex'
            ? compactCodex
            : () => void actions.send(pane, '/compact')
          : null
      }
      onUnqueue={(queuedId) => {
        if (conv) actions.unqueue(conv.id, queuedId)
      }}
      onSendQueued={
        conv && !shellRunning ? (queuedId) => void actions.sendQueued(conv.id, queuedId) : null
      }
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
        label: modelName(t, agent, state, currentModel, conv?.resolvedModel),
        icon: conv ? <ChatAgentIcon agent={agent} size={14} /> : modelGroup?.icon,
        sections: modelGroups,
        value: currentModel,
        onSelect: pickModel,
        onOpen: () => void loadModels(),
        onRefresh: agent === 'opencode' ? refreshOpenCode : undefined,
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
        // A !command runs in the shell; the attachments wait for the next prompt
        const sending = isShellInput(text) ? [] : attachments
        if (sending.length > 0) setAttachments([])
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

  const mcpCard = mcpOpen ? (
    <ChatMcpCard
      agent={agent}
      cwd={workCwd}
      conversationId={conv?.id ?? null}
      onClose={() => setMcpOpen(false)}
    />
  ) : null

  const errorBanner = state.error ? (
    <ChatErrorBanner error={state.error} agent={agent} onInstalled={retryLast} />
  ) : null

  const limitBanner = showLimitBanner ? (
    <div className={styles.limitBanner}>
      <span>
        {hitLimit
          ? t('chatMode.limit.reached', { agent: agentName(t, agent) })
          : t('chatMode.limit.near', { agent: agentName(t, agent), percent: usage ?? 0 })}
      </span>
      <span className={chatViewStyles.spacer} />
      <button type="button" className={styles.bannerBtn} onClick={() => continueIn(otherAgent)}>
        <ChatAgentIcon agent={otherAgent} size={13} />
        {t('chatMode.continueIn', { agent: agentName(t, otherAgent) })}
      </button>
    </div>
  ) : null

  const rootClass = [
    styles.main,
    embedded ? styles.embedded : '',
    state.wide && !embedded ? chatViewStyles.wide : '',
    state.paneCount > 1 && state.focused ? styles.paneFocused : '',
  ].join(' ')

  if (!conv) {
    return (
      <div ref={rootRef} className={rootClass} onMouseDown={() => actions.focusPane(pane)}>
        <ChatMediaContext.Provider value={media}>
          <ChatLightbox owner={mediaOwner} />
          <div className={styles.chatHead}>
            {dragHandle}
            <h1>{t('chatMode.new')}</h1>
            <span className={chatViewStyles.spacer} />
            {headActions}
          </div>
          <ChatPaneDraft
            agent={agent}
            errorBanner={errorBanner}
            mcpCard={mcpCard}
            composer={composer}
            folderOptions={folderOptions}
            draftFolder={draftFolder}
            recent={recent}
            state={state}
            actions={actions}
          />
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
      <ChatMediaContext.Provider value={media}>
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
          <span className={chatViewStyles.spacer} />
          {headActions}
        </div>
        {findOpen ? (
          <ChatFind
            threadRef={threadRef}
            contentKey={`${conv.id}:${conv.messages.length}:${live.busy}`}
            onClose={() => setFindOpen(false)}
          />
        ) : null}
        <ChatThread elementRef={threadRef} conv={conv} live={live} {...threadHandlers} />
        <div className={styles.dock}>
          <div className={chatViewStyles.dockCol}>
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
            <ChatPinnedOrchestration
              conv={conv}
              activity={plannerActivity}
              plannerIds={plannerIds}
              terminalId={typeof pane === 'string' ? pane : ''}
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
            {mcpCard}
            {composer}
          </div>
        </div>
      </ChatMediaContext.Provider>
    </div>
  )
}
