import {
  Bot,
  Check,
  ChevronRight,
  Copy,
  Eraser,
  Eye,
  FolderX,
  Hash,
  Maximize2,
  MoreHorizontal,
  RotateCcw,
  Settings2,
  Square,
  X,
} from 'lucide-react'
import { type MouseEvent, useEffect, useMemo, useState } from 'react'

import { useFocusedPlannerPtyId } from '../../hooks/useAgentsSidebarAutoOpen'
import { useLiveSeconds } from '../../hooks/useLiveSeconds'
import { useSidebarChatTitle } from '../../hooks/useSidebarChatTitle'
import {
  type AgentsPlannerGroup,
  type AgentsProjectGroup,
  groupAgentJobs,
  sumJobCost,
} from '../../lib/agents/agentsPanelGroups'
import { useT } from '../../lib/i18n'
import { nativeSubagentJobs } from '../../lib/orchestrator/orchestratorSubagents'
import { writeClipboardText } from '../../lib/tauri/filesystem'
import {
  orchestratorAnswer,
  orchestratorCancelJob,
  orchestratorClearFinished,
  type OrchestratorDecision,
  type OrchestratorJob,
  type OrchestratorJobStatus,
  orchestratorRestart,
} from '../../lib/tauri/orchestrator'
import { sidebarTerminalDisplayName } from '../../lib/terminals/terminalFactory'
import type { Project, Theme } from '../../lib/types'
import { fmtUsd } from '../../lib/usage/costFormat'
import { useAgentCanvasStore } from '../../stores/agentCanvasStore'
import { useNodeCostPolling, useNodeCostStore } from '../../stores/nodeCostStore'
import {
  retainOrchestratorFeed,
  useOrchestratorFeedStore,
} from '../../stores/orchestratorFeedStore'
import { selectActiveProject, useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { AgentGlyph } from '../OrchestratorPane/AgentGlyph'
import { formatElapsed } from '../OrchestratorPane/nodeFormat'
import { ContextMenu, type MenuItem } from '../ProjectSidebar/ContextMenu'
import { Monogram } from '../ProjectSidebar/normalSidebarPrimitives'
import { DotmCircular2 } from '../ui/DotmCircular2'
import styles from './AgentsPanel.module.css'
import { AgentsSettingsModal } from './AgentsSettingsModal'

const LIVE_STATUSES: ReadonlySet<OrchestratorJobStatus> = new Set(['queued', 'running', 'blocked'])

const TIMELESS_STATUSES: ReadonlySet<OrchestratorJobStatus> = new Set(['interrupted', 'queued'])

function jobTitle(job: OrchestratorJob): string {
  const firstLine = job.spec
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean)
  return firstLine || job.runLabel || job.id
}

function useRevealTerminal() {
  const openTerminalWorkspace = useProjectsStore((s) => s.openTerminalWorkspace)
  const setActiveTerminal = useUiStore((s) => s.setActiveTerminal)
  const requestPaneFocus = useUiStore((s) => s.requestPaneFocus)
  const setActiveView = useUiStore((s) => s.setActiveView)
  return (projectId: string, terminalId: string) => {
    openTerminalWorkspace(projectId, terminalId)
    setActiveTerminal(projectId, terminalId)
    requestPaneFocus(terminalId)
    setActiveView('workspace')
  }
}

function useOpenBoard() {
  const createOrchestratorPane = useProjectsStore((s) => s.createOrchestratorPane)
  const setActiveView = useUiStore((s) => s.setActiveView)
  const reveal = useRevealTerminal()
  return (project: Project) => {
    const existing = project.terminals.find((terminal) => terminal.kind === 'orchestrator')
    if (existing) {
      reveal(project.id, existing.id)
      return
    }
    createOrchestratorPane(project.id, project.defaultCwd ?? project.terminals[0]?.cwd ?? '')
    setActiveView('workspace')
  }
}

export function AgentsPanel() {
  const t = useT()
  const snapshot = useOrchestratorFeedStore((s) => s.snapshot)
  const focusedPlannerPtyId = useFocusedPlannerPtyId()
  const agentsScope = useUiStore((s) => s.agentsScope)
  const scopeIds = useMemo(
    () => (focusedPlannerPtyId ? [focusedPlannerPtyId] : agentsScope),
    [focusedPlannerPtyId, agentsScope],
  )
  const plannerPtyId = scopeIds ? scopeIds[0] : null
  const [showAll, setShowAll] = useState(false)
  useEffect(() => setShowAll(false), [agentsScope])
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const subagentNodes = useAgentCanvasStore((s) => s.nodes)
  const nodeCosts = useNodeCostStore((s) => s.byNodeId)
  const projects = useProjectsStore((s) => s.projects)
  const activeProject = useProjectsStore(selectActiveProject)
  const theme = useProjectsStore((s) => s.preferences.uiTheme)
  const openBoard = useOpenBoard()
  const pushToast = useUiStore((s) => s.pushToast)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [clearing, setClearing] = useState(false)

  useEffect(() => retainOrchestratorFeed(), [])

  useEffect(() => setShowAll(false), [plannerPtyId])

  useNodeCostPolling(subagentNodes)

  const scoped = plannerPtyId !== null && !showAll

  const jobs = useMemo(() => {
    const native = nativeSubagentJobs(subagentNodes, nodeCosts)
    const all = native.length > 0 ? [...(snapshot?.jobs ?? []), ...native] : (snapshot?.jobs ?? [])
    const visible = all.filter((job) => !job.supersededBy)
    return scoped && scopeIds
      ? visible.filter((job) => job.plannerId !== null && scopeIds.includes(job.plannerId))
      : visible
  }, [snapshot, subagentNodes, nodeCosts, scopeIds, scoped])

  const groups = useMemo(
    () => groupAgentJobs(jobs, projects, snapshot?.planners ?? [], activeProject?.id ?? null),
    [jobs, projects, snapshot?.planners, activeProject?.id],
  )

  const runningCount = jobs.filter((job) => job.status === 'running').length
  const waitingCount = jobs.filter((job) => job.status === 'blocked').length
  const queuedCount = jobs.filter((job) => job.status === 'queued').length
  const totalCost = sumJobCost(jobs)
  const finishedCount = jobs.filter((job) => !job.native && !LIVE_STATUSES.has(job.status)).length

  const clearHistory = async () => {
    setClearing(true)
    try {
      const { removed } = await orchestratorClearFinished(scoped ? plannerPtyId : null)
      pushToast({
        title:
          removed.length > 0
            ? t('agentsPanel.cleared', { count: removed.length })
            : t('agentsPanel.nothingToClear'),
        body: '',
      })
    } catch {
      pushToast({ title: t('agentsPanel.clearFailed'), body: '' })
    } finally {
      setClearing(false)
    }
  }

  const toggleProject = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  return (
    <section className={styles.panel} aria-label={t('agentsPanel.title')}>
      <header className={styles.header}>
        <Bot size={15} />
        <span className={styles.headerTitle}>{t('agentsPanel.title')}</span>
        <span className={styles.headerSpacer} />
        {plannerPtyId ? (
          <div className={styles.scopeSwitch} role="group" aria-label={t('agentsPanel.scopeLabel')}>
            <button
              type="button"
              className={styles.scopeOption}
              aria-pressed={!showAll}
              onClick={() => setShowAll(false)}
            >
              {t('agentsPanel.scopeFocused')}
            </button>
            <button
              type="button"
              className={styles.scopeOption}
              aria-pressed={showAll}
              onClick={() => setShowAll(true)}
            >
              {t('agentsPanel.scopeAll')}
            </button>
          </div>
        ) : null}
        <button
          type="button"
          className={styles.iconAction}
          onClick={() => void clearHistory()}
          disabled={clearing || finishedCount === 0}
          title={t('agentsPanel.clearHistory')}
          aria-label={t('agentsPanel.clearHistory')}
        >
          <Eraser size={13} />
        </button>
        <button
          type="button"
          className={styles.iconAction}
          onClick={() => setSettingsOpen(true)}
          title={t('agentsPanel.settings')}
          aria-label={t('agentsPanel.settings')}
        >
          <Settings2 size={13} />
        </button>
        <button
          type="button"
          className={styles.iconAction}
          onClick={() => activeProject && openBoard(activeProject)}
          disabled={!activeProject}
          title={t('agentsPanel.expand')}
          aria-label={t('agentsPanel.expand')}
        >
          <Maximize2 size={13} />
        </button>
      </header>
      <AgentsSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />

      {jobs.length > 0 ? (
        <div className={styles.summary}>
          {waitingCount > 0 ? (
            <span className={styles.summaryWaiting}>
              {t('agentsPanel.waiting', { count: waitingCount })}
            </span>
          ) : null}
          {runningCount > 0 ? (
            <span className={styles.summaryRunning}>
              {t('orchestrator.running', { count: runningCount })}
            </span>
          ) : null}
          {queuedCount > 0 ? <span>{t('orchestrator.queued', { count: queuedCount })}</span> : null}
          {waitingCount + runningCount + queuedCount === 0 ? (
            <span>{t('agentsPanel.allSettled')}</span>
          ) : null}
          {totalCost !== null ? (
            <span className={styles.summaryCost} title={t('orchestrator.costTitle')}>
              {fmtUsd(totalCost)}
            </span>
          ) : null}
        </div>
      ) : null}

      {jobs.length === 0 ? (
        <div className={styles.empty}>
          <Bot size={20} />
          <strong>{t('agentsPanel.emptyTitle')}</strong>
          <span>{t('agentsPanel.emptyBody')}</span>
        </div>
      ) : (
        <div className={styles.list}>
          {groups.map((group) => (
            <ProjectSection
              key={group.key}
              group={group}
              theme={theme}
              collapsed={collapsed.has(group.key)}
              onToggle={() => toggleProject(group.key)}
              onOpenBoard={openBoard}
            />
          ))}
        </div>
      )}
    </section>
  )
}

type ProjectSectionProps = {
  group: AgentsProjectGroup
  theme: Theme
  collapsed: boolean
  onToggle: () => void
  onOpenBoard: (project: Project) => void
}

function ProjectSection({ group, theme, collapsed, onToggle, onOpenBoard }: ProjectSectionProps) {
  const t = useT()
  const { project } = group
  const name = project?.name ?? t('agentsPanel.noProject')

  return (
    <section className={styles.project} aria-label={name}>
      <div className={styles.projectHeader}>
        <button
          type="button"
          className={styles.projectToggle}
          onClick={onToggle}
          aria-expanded={!collapsed}
        >
          <ChevronRight size={12} className={styles.chevron} data-open={!collapsed} />
          {project ? (
            <Monogram
              name={project.name}
              iconUrl={project.iconUrl}
              color={project.color}
              size={16}
            />
          ) : (
            <span className={styles.noProjectIcon} aria-hidden>
              <FolderX size={12} />
            </span>
          )}
          <span className={styles.projectName}>{name}</span>
          {group.waiting > 0 ? (
            <span
              className={styles.projectWaiting}
              title={t('agentsPanel.waiting', { count: group.waiting })}
            >
              {group.waiting}
            </span>
          ) : null}
          {group.running > 0 ? (
            <span
              className={styles.projectRunning}
              title={t('orchestrator.running', { count: group.running })}
            >
              <span className={styles.runningDot} aria-hidden />
              {group.running}
            </span>
          ) : null}
          {group.costUsd !== null ? (
            <span className={styles.projectCost} title={t('orchestrator.costTitle')}>
              {fmtUsd(group.costUsd)}
            </span>
          ) : null}
        </button>
        {project ? (
          <button
            type="button"
            className={styles.iconAction}
            onClick={() => onOpenBoard(project)}
            title={t('agentsPanel.openBoard')}
            aria-label={t('agentsPanel.openBoard')}
          >
            <Maximize2 size={12} />
          </button>
        ) : null}
      </div>
      {collapsed ? null : (
        <div className={styles.projectBody}>
          {group.planners.map((planner) => (
            <PlannerBlock
              key={planner.key}
              planner={planner}
              projectId={project?.id ?? null}
              theme={theme}
              onOpenBoard={project ? () => onOpenBoard(project) : null}
            />
          ))}
        </div>
      )}
    </section>
  )
}

type PlannerBlockProps = {
  planner: AgentsPlannerGroup
  projectId: string | null
  theme: Theme
  onOpenBoard: (() => void) | null
}

function PlannerBlock({ planner, projectId, theme, onOpenBoard }: PlannerBlockProps) {
  const t = useT()
  const reveal = useRevealTerminal()
  const [showFinished, setShowFinished] = useState(false)
  const { terminal } = planner
  const activeTab =
    terminal?.tabs.find((tab) => tab.id === terminal.activeTabId) ?? terminal?.tabs[0]
  const chatTitle = useSidebarChatTitle(activeTab)
  const name = terminal
    ? sidebarTerminalDisplayName(terminal, chatTitle)
    : (planner.label ??
      (planner.plannerId ? t('agentsPanel.plannerClosed') : t('agentsPanel.noPlanner')))
  const canReveal = terminal !== null && projectId !== null
  const total = planner.active.length + planner.finished.length

  return (
    <div className={styles.planner}>
      <button
        type="button"
        className={styles.plannerHeader}
        disabled={!canReveal}
        onClick={() => canReveal && reveal(projectId, terminal.id)}
        title={
          canReveal
            ? t('orchestrator.plannerNodeTitle')
            : planner.plannerId
              ? t('orchestrator.plannerGone')
              : undefined
        }
      >
        <AgentGlyph agent={planner.agent} theme={theme} size={13} className={styles.glyph} />
        <span className={styles.plannerName}>{name}</span>
        <span className={styles.plannerCount}>{total}</span>
      </button>
      <div className={styles.plannerJobs}>
        {planner.active.map((job) => (
          <AgentJobRow key={job.id} job={job} theme={theme} onOpenBoard={onOpenBoard} />
        ))}
        {planner.finished.length > 0 ? (
          <button
            type="button"
            className={styles.finishedToggle}
            onClick={() => setShowFinished((value) => !value)}
            aria-expanded={showFinished}
          >
            <ChevronRight size={11} className={styles.chevron} data-open={showFinished} />
            {t('agentsPanel.finished', { count: planner.finished.length })}
          </button>
        ) : null}
        {showFinished
          ? planner.finished.map((job) => (
              <AgentJobRow key={job.id} job={job} theme={theme} onOpenBoard={onOpenBoard} />
            ))
          : null}
      </div>
    </div>
  )
}

type AgentJobRowProps = {
  job: OrchestratorJob
  theme: Theme
  onOpenBoard: (() => void) | null
}

function AgentJobRow({ job, theme, onOpenBoard }: AgentJobRowProps) {
  const t = useT()
  const pushToast = useUiStore((s) => s.pushToast)
  const [acting, setActing] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const live = LIVE_STATUSES.has(job.status)
  const liveSeconds = useLiveSeconds(TIMELESS_STATUSES.has(job.status) ? null : job.seconds, live)
  const elapsed = formatElapsed(liveSeconds)
  const model = job.native ? t('agentsPanel.subagent') : job.model
  const details = job.native
    ? []
    : [job.model, job.effort, job.role].filter((value): value is string => Boolean(value))
  const cost = job.costUsd !== null ? fmtUsd(job.costUsd) : null
  const ask = job.native ? null : job.pendingApproval
  const canStop = live && !job.native
  const canRestart = !live && !job.native
  const restartLabel =
    job.status === 'interrupted' ? t('agentsPanel.resume') : t('orchestrator.menuRestart')

  const run = async (action: () => Promise<unknown>, failure: string) => {
    setActing(true)
    try {
      await action()
    } catch {
      pushToast({ title: failure, body: '' })
    } finally {
      setActing(false)
    }
  }

  const cancel = () => run(() => orchestratorCancelJob(job.id), t('orchestrator.stopFailed'))
  const restart = () => run(() => orchestratorRestart(job.id), t('agentsPanel.restartFailed'))
  const answer = (decision: OrchestratorDecision) => () =>
    run(() => orchestratorAnswer(job.id, decision), t('orchestrator.answerFailed'))
  const copy = (text: string) =>
    void writeClipboardText(text)
      .then(() => pushToast({ title: t('agentsPanel.copied'), body: '' }))
      .catch(() => {})

  const openMenu = (event: MouseEvent) => {
    event.preventDefault()
    setMenu({ x: event.clientX, y: event.clientY })
  }

  const menuItems: MenuItem[] = []
  if (onOpenBoard) {
    menuItems.push({
      kind: 'item',
      label: t('agentsPanel.openOnBoard'),
      icon: <Eye size={13} />,
      onClick: onOpenBoard,
    })
  }
  if (canRestart) {
    menuItems.push({
      kind: 'item',
      label: restartLabel,
      icon: <RotateCcw size={13} />,
      onClick: () => void restart(),
    })
  }
  menuItems.push(
    {
      kind: 'item',
      label: t('agentsPanel.copyPrompt'),
      icon: <Copy size={13} />,
      onClick: () => copy(job.spec),
    },
    {
      kind: 'item',
      label: t('agentsPanel.copyId'),
      icon: <Hash size={13} />,
      onClick: () => copy(job.id),
    },
  )
  if (canStop) {
    menuItems.push(
      { kind: 'separator' },
      {
        kind: 'item',
        label: t('orchestrator.menuStop'),
        icon: <Square size={13} />,
        danger: true,
        onClick: () => void cancel(),
      },
    )
  }

  return (
    <article
      className={styles.job}
      data-status={job.status}
      onContextMenu={openMenu}
      onDoubleClick={onOpenBoard ?? undefined}
    >
      <span className={styles.avatar} title={job.agent ?? undefined}>
        <AgentGlyph agent={job.agent} theme={theme} size={16} className={styles.avatarGlyph} />
        <span className={styles.statusBadge}>
          {job.status === 'running' ? (
            <DotmCircular2
              size={8}
              dotSize={2}
              cellPadding={0}
              speed={1.2}
              ariaLabel={t('orchestrator.status.running')}
            />
          ) : (
            <span className={styles.dot} aria-hidden />
          )}
        </span>
      </span>
      <div className={styles.jobBody}>
        <div className={styles.jobTop}>
          <span className={styles.jobTitle} title={job.spec}>
            {jobTitle(job)}
          </span>
          {elapsed && <span className={styles.elapsed}>{elapsed}</span>}
        </div>
        <div className={styles.jobMeta}>
          <span className={styles.statusLabel}>{t(`orchestrator.status.${job.status}`)}</span>
          {model ? (
            <span className={styles.details} title={details.join(' · ') || undefined}>
              {model}
            </span>
          ) : null}
          {cost && (
            <span className={styles.cost} title={t('orchestrator.costTitle')}>
              {cost}
            </span>
          )}
        </div>
        {ask ? (
          <div className={styles.ask}>
            <span className={styles.askWhat}>
              {t(
                ask.kind === 'fileChange'
                  ? 'orchestrator.askFileChange'
                  : 'orchestrator.askCommand',
              )}
            </span>
            {ask.command ? (
              <code className={styles.askCommand} title={ask.command}>
                {ask.command}
              </code>
            ) : null}
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.answerButton}
                data-decision="accept"
                onClick={answer('accept')}
                disabled={acting}
                title={t('orchestrator.answerAcceptTitle')}
              >
                <Check size={11} />
                {t('orchestrator.answerAccept')}
              </button>
              <button
                type="button"
                className={styles.answerButton}
                onClick={answer('decline')}
                disabled={acting}
                title={t('orchestrator.answerDeclineTitle')}
              >
                <X size={11} />
                {t('orchestrator.answerDecline')}
              </button>
            </div>
          </div>
        ) : null}
      </div>
      <div className={styles.rowActions}>
        {canStop ? (
          <button
            type="button"
            className={styles.iconAction}
            onClick={() => void cancel()}
            disabled={acting}
            title={t('orchestrator.menuStop')}
            aria-label={t('orchestrator.menuStop')}
          >
            <Square size={11} />
          </button>
        ) : null}
        {canRestart ? (
          <button
            type="button"
            className={styles.iconAction}
            data-reveal
            onClick={() => void restart()}
            disabled={acting}
            title={restartLabel}
            aria-label={restartLabel}
          >
            <RotateCcw size={11} />
          </button>
        ) : null}
        <button
          type="button"
          className={styles.iconAction}
          data-reveal
          onClick={openMenu}
          title={t('agentsPanel.more')}
          aria-label={t('agentsPanel.more')}
        >
          <MoreHorizontal size={12} />
        </button>
      </div>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />
      ) : null}
    </article>
  )
}
