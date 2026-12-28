import { Grid2X2, MessageSquare, Plus, SquareTerminal, Workflow } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { useRouter9Runtime } from '../../../hooks/useRouter9Runtime'
import {
  agentLabel,
  isAgentEnabled,
  resolveUnrestrictedFlag,
  useAgentTypes,
} from '../../../lib/agents/agentProviders'
import { useT } from '../../../lib/i18n'
import {
  DEFAULT_GRID_ID,
  hasCustomProjectGrids,
  openProjectGrids,
} from '../../../lib/layout/projectGrids'
import { enableOrchestratorFeature } from '../../../lib/orchestrator/orchestratorUsageAccess'
import { pickDirectory } from '../../../lib/platform/dialog'
import { isWindows } from '../../../lib/platform/platform'
import { wslTargetFor } from '../../../lib/platform/wsl'
import { router9RoutingReady } from '../../../lib/router9'
import { visibleGridId } from '../../../lib/sessions/quickSessions'
import type { AgentType } from '../../../lib/types'
import { useChatStore } from '../../../stores/chatStore'
import { getProjectDefaultCwd, useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { startPermissionMode } from '../../ChatView/chatOptions'
import { AgentIcon } from '../../icons/AgentIcons'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { isResumableAgent } from '../sessions/useAgentSessions'
import { NewTerminalAdvancedOptions } from './NewTerminalAdvancedOptions'
import { NEW_GRID, UNGROUPED_GRID } from './newTerminalConstants'
import { NewTerminalFolder } from './NewTerminalFolder'
import styles from './NewTerminalModal.module.css'
import { NewTerminalOrchestration, type OrchestrationStyle } from './NewTerminalOrchestration'
import {
  createResumedTerminal,
  findOpenChat,
  focusOpenChat,
  recentTerminalFolders,
} from './newTerminalResume'
import { ResumeChatField, type ResumeChoice } from './ResumeChatField'
import { RowSelect, type RowSelectOption } from './RowSelect'
import { SubmitError } from './SubmitError'
import { submitOnCtrlEnter, useGuardedSubmit } from './useGuardedSubmit'

const PLANNER_AGENTS: AgentType[] = ['claude', 'codex']
const CHAT_AGENTS: AgentType[] = ['claude', 'codex']

type SessionMode = 'chat' | 'terminal'

export function NewTerminalModal() {
  const t = useT()
  const open = useUiStore((s) => s.openModal === 'newTerminal')
  const context = useUiStore((s) => s.modalContext) as {
    projectId?: string
    gridId?: string
    // Callers that need a particular kind of terminal narrow the choice rather than opening a
    // second modal that would drift from this one.
    only?: AgentType[]
    titleKey?: 'term.newTerminalTitle' | 'term.newPlannerTitle'
  } | null
  const closeModal = useUiStore((s) => s.closeModal)
  const createAgentTerminal = useProjectsStore((s) => s.createAgentTerminal)
  const createOrchestratorPane = useProjectsStore((s) => s.createOrchestratorPane)
  const groupPanes = useProjectsStore((s) => s.groupPanes)
  const createChatPane = useProjectsStore((s) => s.createChatPane)
  const createConversation = useChatStore((s) => s.createConversation)
  const alwaysStartUnrestricted = useProjectsStore((s) => s.preferences.alwaysStartUnrestricted)
  const defaultRuntimeProfile = useProjectsStore(
    (s) => s.preferences.defaultRuntimeProfile ?? 'lean',
  )
  const lastMode = useProjectsStore((s) => s.preferences.lastSessionMode)
  const lastOrchestration = useProjectsStore((s) => s.preferences.lastOrchestration ?? 'off')
  const setPreferences = useProjectsStore((s) => s.setPreferences)
  const workersOnScreen = useProjectsStore((s) => s.preferences.workersOnScreen)
  const project = useProjectsStore((s) =>
    context?.projectId ? (s.projects.find((p) => p.id === context.projectId) ?? null) : null,
  )
  const projects = useProjectsStore((s) => s.projects)
  const enabled = useProjectsStore((s) => s.preferences.enabledAgents)
  const wslEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.wsl)
  const terminalTheme = useProjectsStore(
    (s) => s.preferences.terminalTheme ?? s.preferences.uiTheme,
  )

  const router9 = useRouter9Runtime(open)
  const [useRouter9, setUseRouter9] = useState(false)
  const [mode, setMode] = useState<SessionMode>('terminal')
  const [orchestrate, setOrchestrate] = useState(false)
  const [style, setStyle] = useState<OrchestrationStyle>('minimal')
  const [type, setType] = useState<AgentType>('claude')
  const [createMore, setCreateMore] = useState(false)
  const [cwd, setCwd] = useState('')
  const [unrestricted, setUnrestricted] = useState<Partial<Record<AgentType, boolean>>>({})
  const [runAsAdmin, setRunAsAdmin] = useState(false)
  const [selectedGridId, setSelectedGridId] = useState(UNGROUPED_GRID)
  const [newGridName, setNewGridName] = useState('')
  const [gridError, setGridError] = useState('')
  const [resumeChoice, setResumeChoice] = useState<ResumeChoice | null>(null)

  const only = context?.only
  const isPlannerContext = context?.titleKey === 'term.newPlannerTitle'
  const allAgents = useAgentTypes().map((type) => ({ type, label: agentLabel(type) }))
  const visibleAgents = allAgents.filter(
    (agent) => isAgentEnabled(enabled, agent.type) && (!only || only.includes(agent.type)),
  )
  const plannerAgents = visibleAgents.filter((a) => PLANNER_AGENTS.includes(a.type))
  const chatAgents = visibleAgents.filter((a) => CHAT_AGENTS.includes(a.type))
  const canOrchestrate = !isPlannerContext && plannerAgents.length > 0
  const canChat = !isPlannerContext && !only && chatAgents.length > 0
  const chatting = canChat && mode === 'chat'
  const orchestrating = canOrchestrate && orchestrate
  // Minimal keeps the workers inside the session itself; a board puts the planner beside a canvas.
  const withBoard = orchestrating && style === 'board'
  const modeAgents = chatting ? chatAgents : orchestrating ? plannerAgents : visibleAgents
  const defaultType =
    visibleAgents.find((agent) => agent.type === 'claude')?.type ??
    visibleAgents[0]?.type ??
    'shell'
  const selectedAgent = allAgents.find((agent) => agent.type === type) ?? allAgents[0]
  const inheritedCwd = useMemo(() => getProjectDefaultCwd(project, projects), [project, projects])
  const recentFolders = useMemo(() => recentTerminalFolders(projects), [projects])

  const startMode: SessionMode = lastMode === 'chat' && canChat ? 'chat' : 'terminal'
  const startOrchestrate = canOrchestrate && lastOrchestration !== 'off'
  const startStyle: OrchestrationStyle = lastOrchestration === 'board' ? 'board' : 'minimal'
  const startPreferred =
    startMode === 'chat'
      ? useChatStore.getState().draftAgent
      : useProjectsStore.getState().preferences.lastTerminalCreation?.firstTab.type
  const startAgents =
    startMode === 'chat' ? chatAgents : startOrchestrate ? plannerAgents : visibleAgents
  const startType =
    startAgents.find((agent) => agent.type === startPreferred)?.type ??
    startAgents[0]?.type ??
    defaultType

  const visibleGrid = project ? visibleGridId(project) : undefined

  // Creating a session saves the choices it used, which the effect below starts from. While the
  // dialog stays open for more, they must not reset it.
  const keepChoices = useRef(false)
  useEffect(() => {
    if (!open) keepChoices.current = false
    if (!open || keepChoices.current) return
    setCwd(inheritedCwd)
    setType(startType)
    setMode(startMode)
    setOrchestrate(startOrchestrate)
    setStyle(startStyle)
    setCreateMore(false)
    setRunAsAdmin(false)
    setUseRouter9(router9.config.defaultForNewAgents)
    setUnrestricted({
      shell: alwaysStartUnrestricted,
      claude: alwaysStartUnrestricted,
      codex: alwaysStartUnrestricted,
      copilot: alwaysStartUnrestricted,
      antigravity: alwaysStartUnrestricted,
      opencode: alwaysStartUnrestricted,
      freebuff: alwaysStartUnrestricted,
      mimo: alwaysStartUnrestricted,
      kiro: alwaysStartUnrestricted,
      kimi: alwaysStartUnrestricted,
      grok: alwaysStartUnrestricted,
      codewhale: alwaysStartUnrestricted,
    })
    const initialGrid = context?.gridId ?? visibleGrid
    setSelectedGridId(
      !initialGrid || initialGrid === DEFAULT_GRID_ID ? UNGROUPED_GRID : initialGrid,
    )
    setNewGridName('')
    setGridError('')
    setResumeChoice(null)
  }, [
    open,
    context?.projectId,
    context?.gridId,
    visibleGrid,
    inheritedCwd,
    startType,
    startMode,
    startOrchestrate,
    startStyle,
    alwaysStartUnrestricted,
    router9.config.defaultForNewAgents,
  ])

  const reset = () => {
    setType(defaultType)
    setMode('terminal')
    setOrchestrate(false)
    setCreateMore(false)
    setUseRouter9(false)
    setCwd('')
    setUnrestricted({
      shell: false,
      claude: false,
      codex: false,
      copilot: false,
      antigravity: false,
      opencode: false,
      freebuff: false,
      mimo: false,
      kiro: false,
      kimi: false,
      grok: false,
      codewhale: false,
    })
    setRunAsAdmin(false)
    setSelectedGridId(UNGROUPED_GRID)
    setNewGridName('')
    setGridError('')
    setResumeChoice(null)
  }

  // Without a key the injected environment would be empty, so the toggle would silently do nothing.
  const routingAvailable = router9RoutingReady(
    router9.config,
    type,
    router9.hasInstall,
    router9.remoteKeySaved,
  )
  const routingRemote = router9.config.mode === 'remote'
  const resumeCwd = cwd.trim() || inheritedCwd
  const canResume =
    !chatting && !orchestrating && !isPlannerContext && isResumableAgent(type) && Boolean(resumeCwd)
  // A choice made for another agent or folder no longer points at a chat that pane can open.
  const resume =
    canResume && resumeChoice?.agent === type && resumeChoice.cwd === resumeCwd
      ? resumeChoice
      : null

  const guarded = useGuardedSubmit(async () => {
    if (!context?.projectId) return
    const finalName = selectedAgent.label
    const finalCwd = cwd.trim() || inheritedCwd
    let gridId: string | undefined = selectedGridId
    if (selectedGridId === NEW_GRID) {
      const created = useProjectsStore.getState().createProjectGrid(context.projectId, newGridName)
      if (!created) {
        setGridError(t('projectGrid.invalidName'))
        return
      }
      gridId = created
      setSelectedGridId(created)
    } else if (selectedGridId === UNGROUPED_GRID) {
      gridId = project?.grids?.length ? DEFAULT_GRID_ID : undefined
    }
    keepChoices.current = createMore
    setPreferences({
      lastSessionMode: chatting ? 'chat' : 'terminal',
      ...(canOrchestrate ? { lastOrchestration: orchestrating ? style : 'off' } : {}),
    })
    // A planner, chat or terminal, receives the orchestration tools only when it launches: turn the
    // feature on before adding it, so no restart is needed.
    if (orchestrating) enableOrchestratorFeature()
    // With workers on screen each worker opens as its own pane, so the canvas is left out.
    const addBoard = withBoard && !workersOnScreen
    if (chatting) {
      const chatAgent = type === 'codex' ? 'codex' : 'claude'
      if (useChatStore.getState().draftAgent !== chatAgent) {
        useChatStore.getState().setDraftAgent(chatAgent)
      }
      const draftMode = useChatStore.getState().draftPermissionMode
      const conversationId = createConversation({
        agent: chatAgent,
        cwd: finalCwd,
        projectId: context.projectId,
        permissionMode: startPermissionMode(Boolean(unrestricted[type]), draftMode),
      })
      const chatPane = createChatPane(context.projectId, {
        conversationId,
        name: t('chatMode.new'),
        cwd: finalCwd,
        gridId,
        orchestrate: orchestrating,
      })
      if (addBoard) {
        const canvas = createOrchestratorPane(context.projectId, finalCwd)
        groupPanes(context.projectId, [chatPane.id, canvas.id], {
          kind: 'orchestration',
          plannerId: chatPane.id,
        })
      }
      if (createMore && !withBoard) return
      reset()
      closeModal()
      return
    }
    const openChat = resume && findOpenChat(useProjectsStore.getState().projects, type, resume.id)
    if (openChat) {
      focusOpenChat(openChat)
      reset()
      closeModal()
      return
    }
    const flag = resolveUnrestrictedFlag(type)
    const extraArgs = unrestricted[type] && flag ? [flag] : undefined
    const creation = {
      name: finalName,
      cwd: finalCwd,
      firstTab: {
        type,
        cwd: finalCwd,
        extraArgs,
        runAsAdmin: type === 'shell' && !orchestrating && runAsAdmin,
        runtimeProfile: defaultRuntimeProfile,
        useRouter9: routingAvailable && useRouter9,
      },
    }
    setPreferences({ lastTerminalCreation: creation })
    const terminal = resume
      ? createResumedTerminal(context.projectId, { ...creation, gridId }, resume)
      : await createAgentTerminal(context.projectId, {
          ...creation,
          gridId,
          // A planner added from a board was asked for just the same.
          orchestrate: orchestrating || isPlannerContext,
        })
    if (addBoard) {
      const canvas = createOrchestratorPane(context.projectId, finalCwd)
      groupPanes(context.projectId, [terminal.id, canvas.id], { kind: 'orchestration' })
    }
    if (createMore && !withBoard) return
    reset()
    closeModal()
  })

  const wslTarget = wslTargetFor(cwd || inheritedCwd, wslEnabled)

  const browse = async () => {
    const dir = await pickDirectory({ defaultPath: cwd || inheritedCwd || undefined })
    if (dir) setCwd(dir)
  }

  const keepAllowedType = (allowed: typeof visibleAgents) => {
    if (!allowed.some((agent) => agent.type === type)) setType(allowed[0]?.type ?? defaultType)
  }

  const chooseMode = (next: SessionMode) => {
    setMode(next)
    keepAllowedType(next === 'chat' ? chatAgents : orchestrating ? plannerAgents : visibleAgents)
  }

  const toggleOrchestrate = () => {
    const next = !orchestrate
    setOrchestrate(next)
    if (next && !chatting) keepAllowedType(plannerAgents)
  }

  const gridOptions: RowSelectOption[] = [
    { value: UNGROUPED_GRID, title: t('projectGrid.default'), icon: <SquareTerminal size={15} /> },
    ...(project ? openProjectGrids(project) : []).map((grid) => ({
      value: grid.id,
      title: grid.name,
      icon: <Grid2X2 size={15} />,
    })),
    { value: NEW_GRID, title: t('projectGrid.newGridOption'), icon: <Plus size={15} /> },
  ]

  const modeOptions: RowSelectOption[] = [
    ...(canChat
      ? [
          {
            value: 'chat',
            title: t('term.openAsChat'),
            description: t('term.openAsChatDesc'),
            icon: <MessageSquare size={15} />,
          },
        ]
      : []),
    {
      value: 'terminal',
      title: t('term.openAsTerminal'),
      description: t('term.openAsTerminalDesc'),
      icon: <SquareTerminal size={15} />,
    },
  ]
  const modeMeta = {
    chat: {
      icon: <MessageSquare size={15} />,
      title: 'term.openAsChat',
      side: 'term.openAsChatSide',
    },
    terminal: {
      icon: <SquareTerminal size={15} />,
      title: 'term.openAsTerminal',
      side: 'term.openAsTerminalSide',
    },
  } as const
  const currentMode = modeMeta[chatting ? 'chat' : 'terminal']
  const showUnrestricted = chatting || Boolean(resolveUnrestrictedFlag(type))
  const unrestrictedTitle = chatting ? t('chatMode.mode.bypass') : t('term.unrestricted')
  const unrestrictedHint = chatting
    ? t(type === 'codex' ? 'chatMode.mode.bypassCodexHint' : 'chatMode.mode.bypassHint')
    : t('term.unrestrictedDescription')
  const showAdmin = isWindows() && type === 'shell' && !orchestrating && !chatting
  const showRouting = routingAvailable && !chatting
  const showGrid = Boolean(
    project &&
    project.mode !== 'agentSandbox' &&
    (hasCustomProjectGrids(project) || project.gridTabs),
  )
  const gridTitle =
    selectedGridId === NEW_GRID
      ? newGridName.trim() || t('projectGrid.newGrid')
      : (gridOptions.find((option) => option.value === selectedGridId)?.title ??
        t('projectGrid.default'))
  const advancedOn = [
    showGrid && selectedGridId !== UNGROUPED_GRID ? gridTitle : null,
    showUnrestricted && unrestricted[type] ? unrestrictedTitle : null,
    showAdmin && runAsAdmin ? t('term.runAsAdmin') : null,
    showRouting && useRouter9 ? t('router9.routeToggle') : null,
  ].filter(Boolean)
  const showAdvanced = showGrid || showUnrestricted || showAdmin || showRouting

  const agentOptions: RowSelectOption[] = modeAgents.map((agent) => ({
    value: agent.type,
    title: agent.label,
    icon: <AgentIcon type={agent.type} size={17} theme={terminalTheme} />,
  }))

  return (
    <Modal
      open={open}
      onClose={() => {
        reset()
        closeModal()
      }}
      className={styles.modal}
      title={t(context?.titleKey ?? 'term.newTerminalTitle')}
      width={500}
      footer={
        <>
          {withBoard ? (
            <button
              type="button"
              role="switch"
              className={styles.createMore}
              aria-checked={workersOnScreen}
              title={t('term.workersOnScreenDesc')}
              onClick={() => setPreferences({ workersOnScreen: !workersOnScreen })}
            >
              <span
                className={`${styles.switchTrack} ${workersOnScreen ? styles.switchTrackOn : ''}`}
                aria-hidden="true"
              />
              {t('prefs.orchestrationWorkersOnScreen')}
            </button>
          ) : (
            <button
              type="button"
              className={styles.createMore}
              aria-pressed={createMore}
              onClick={() => setCreateMore((value) => !value)}
            >
              <span
                className={`${styles.switchTrack} ${createMore ? styles.switchTrackOn : ''}`}
                aria-hidden="true"
              />
              {t('term.createMore')}
            </button>
          )}
          <span className={styles.footerFill} />
          <Button type="button" onClick={closeModal}>
            {t('term.cancel')}
          </Button>
          <Button
            variant="primary"
            type="button"
            className={styles.submitButton}
            onClick={guarded.submit}
            disabled={!context?.projectId || guarded.pending}
          >
            {orchestrating
              ? t('term.createOrchestration')
              : chatting
                ? t('term.openChat')
                : t('term.openAgent', { agent: selectedAgent.label })}
            <span className={styles.shortcut}>Ctrl+↵</span>
          </Button>
        </>
      }
    >
      <div onKeyDown={(event) => submitOnCtrlEnter(event, guarded.submit)}>
        <div className={styles.fields}>
          {isPlannerContext && project ? (
            <div className={styles.contextLine}>
              <span className={styles.contextIcon}>
                <Workflow size={15} />
              </span>
              <span>{t('term.plannerContext', { project: project.name })}</span>
            </div>
          ) : null}

          {modeOptions.length > 1 ? (
            <div className={styles.field}>
              <span className={styles.fieldLabel}>
                <span className={styles.fieldLabelText}>{t('term.openAs')}</span>
              </span>
              <RowSelect
                field="mode"
                autoFocus
                ariaLabel={t('term.openAs')}
                value={mode}
                options={modeOptions}
                onChange={(value) => chooseMode(value as SessionMode)}
                icon={currentMode.icon}
                title={t(currentMode.title)}
                side={t(currentMode.side)}
              />
            </div>
          ) : null}

          {canOrchestrate ? (
            <NewTerminalOrchestration
              on={orchestrating}
              style={style}
              onToggle={toggleOrchestrate}
              onStyle={setStyle}
            />
          ) : null}

          <div className={styles.field}>
            <span className={styles.fieldLabel}>
              <span className={styles.fieldLabelText}>
                {orchestrating || isPlannerContext ? t('term.plannerLabel') : t('term.agentLabel')}
              </span>
            </span>
            <RowSelect
              field="agent"
              autoFocus={modeOptions.length <= 1}
              ariaLabel={orchestrating ? t('term.plannerLabel') : t('term.agentLabel')}
              value={type}
              options={agentOptions}
              onChange={(value) => setType(value as AgentType)}
              icon={<AgentIcon type={type} size={17} theme={terminalTheme} />}
              title={selectedAgent.label}
              side={orchestrating ? t('term.plannerSide') : undefined}
            />
          </div>

          <NewTerminalFolder
            label={orchestrating ? t('term.projectLabel') : t('term.folderLabel')}
            cwd={cwd}
            paths={[inheritedCwd, ...recentFolders]}
            distro={wslTarget?.distro ?? null}
            onChange={setCwd}
            onBrowse={() => void browse()}
          />

          {canResume && isResumableAgent(type) ? (
            <ResumeChatField
              agent={type}
              cwd={resumeCwd}
              value={resume}
              onChange={setResumeChoice}
            />
          ) : null}
        </div>

        {showAdvanced ? (
          <NewTerminalAdvancedOptions
            t={t}
            advancedOn={advancedOn}
            showGrid={showGrid}
            selectedGridId={selectedGridId}
            setSelectedGridId={setSelectedGridId}
            gridOptions={gridOptions}
            gridTitle={gridTitle}
            newGridName={newGridName}
            setNewGridName={setNewGridName}
            gridError={gridError}
            setGridError={setGridError}
            showUnrestricted={showUnrestricted}
            type={type}
            unrestricted={unrestricted}
            setUnrestricted={setUnrestricted}
            unrestrictedTitle={unrestrictedTitle}
            unrestrictedHint={unrestrictedHint}
            showAdmin={showAdmin}
            runAsAdmin={runAsAdmin}
            setRunAsAdmin={setRunAsAdmin}
            showRouting={showRouting}
            useRouter9={useRouter9}
            setUseRouter9={setUseRouter9}
            routingRemote={routingRemote}
            router9={router9}
          />
        ) : null}
        <SubmitError error={guarded.error} />
      </div>
    </Modal>
  )
}
