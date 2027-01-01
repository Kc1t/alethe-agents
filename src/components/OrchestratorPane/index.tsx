import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { useOrchestratorQuotaWarnings } from '../../hooks/useOrchestratorQuotaWarnings'
import { useT } from '../../lib/i18n'
import {
  focusView,
  layoutPlannerBoard,
  type LayoutShell,
  mediaNodeId,
  type NodeHeights,
} from '../../lib/orchestrator/orchestratorGraph'
import {
  extractMediaItems,
  type MediaItem,
  splitPromotedMedia,
} from '../../lib/orchestrator/orchestratorMedia'
import {
  aggregateAgentSpend,
  attentionOf,
  boardPlannerIds,
  emptyCounts,
  findPlannerTerminal,
  groupPlanners,
} from '../../lib/orchestrator/orchestratorRuns'
import { shellsForBoard } from '../../lib/orchestrator/orchestratorShells'
import { resolveShortcuts } from '../../lib/orchestrator/orchestratorShortcuts'
import { nativeSubagentJobs } from '../../lib/orchestrator/orchestratorSubagents'
import { terminalPlannerIds } from '../../lib/orchestrator/plannerIds'
import { orchestratorRestart, type OrchestratorSnapshot } from '../../lib/tauri'
import type { Terminal } from '../../lib/types'
import { useAgentCanvasStore } from '../../stores/agentCanvasStore'
import { useNodeCostPolling, useNodeCostStore } from '../../stores/nodeCostStore'
import {
  retainOrchestratorFeed,
  useOrchestratorFeedStore,
} from '../../stores/orchestratorFeedStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useUiStore } from '../../stores/uiStore'
import { BoardCanvas } from './BoardCanvas'
import { OrchestratorHeader } from './OrchestratorHeader'
import { type InspectorTarget, OrchestratorInspector } from './OrchestratorInspector'
import {
  attentionFirst,
  type AttentionRow,
  canStop,
  opensByDefault,
  plannerKey,
} from './orchestratorPane.helpers'
import styles from './OrchestratorPane.module.css'
import type { BindNode, WorkerMenuFn } from './orchestratorPane.types'
import { PlannerTabs } from './PlannerTabs'
import { SummaryRail } from './SummaryRail'
import { useBoardViewport } from './useBoardViewport'
import { useOrchestratorActions } from './useOrchestratorActions'
import { WorkerContextMenu } from './WorkerContextMenu'

export { ApprovalAsk, type ApprovalAskProps } from './WorkerNode'

const CallableTools = lazy(() =>
  import('../CallableTools').then((module) => ({ default: module.CallableTools })),
)

const EMPTY: OrchestratorSnapshot = {
  jobs: [],
  planners: [],
  running: 0,
  queued: 0,
  concurrencyLimit: 0,
  shells: [],
  roles: [],
}

export type OrchestratorPaneProps = {
  projectId: string
  terminal: Terminal
  /** Shown alone in its own window (#247), away from the workspace it would otherwise act on. */
  detached?: boolean
}

export const OrchestratorPane = memo(function OrchestratorPane({
  projectId,
  terminal,
  detached = false,
}: OrchestratorPaneProps) {
  const t = useT()
  const theme = useProjectsStore((state) => state.preferences.uiTheme)
  const workersOnScreen = useProjectsStore((state) => state.preferences.workersOnScreen)
  const setPreferences = useProjectsStore((state) => state.setPreferences)
  const closePane = useProjectsStore((state) => state.closePane)
  const projects = useProjectsStore((state) => state.projects)
  const openTerminalWorkspace = useProjectsStore((state) => state.openTerminalWorkspace)
  const createTerminal = useProjectsStore((state) => state.createTerminal)
  const deleteTerminal = useProjectsStore((state) => state.deleteTerminal)
  const setActiveTab = useProjectsStore((state) => state.setActiveTab)
  const pushToast = useUiStore((state) => state.pushToast)
  const openModal = useUiStore((state) => state.openModal_)
  const setActiveTerminal = useUiStore((state) => state.setActiveTerminal)
  const setActiveView = useUiStore((state) => state.setActiveView)
  const requestPaneFocus = useUiStore((state) => state.requestPaneFocus)
  const setInspectorPty = useUiStore((state) => state.setInspectorPty)
  const snapshot = useOrchestratorFeedStore((state) => state.snapshot) ?? EMPTY
  const quotaWarnings = useOrchestratorQuotaWarnings()
  const [selectedPlanner, setSelectedPlanner] = useState<string | null>(null)
  const [showsTools, setShowsTools] = useState(false)
  const [inspecting, setInspecting] = useState<{ kind: 'worker' | 'shell'; id: string } | null>(
    null,
  )
  const [workerMenu, setWorkerMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [openRuns, setOpenRuns] = useState<Record<string, boolean>>({})
  const [summaryOpen, setSummaryOpen] = useState(true)
  const [heights, setHeights] = useState<NodeHeights>({})
  // The pane has no terminal theme of its own yet; every other host of XTermView derives it this
  // way (see TerminalPane/index.tsx:138-140).
  const terminalTheme = useProjectsStore(
    (state) => state.preferences.terminalTheme ?? state.preferences.uiTheme,
  )
  const storedShortcuts = useProjectsStore((state) => state.preferences.orchestratorShortcuts)
  const shortcuts = useMemo(() => resolveShortcuts(storedShortcuts, t), [storedShortcuts, t])
  // A planner is an agent terminal, so adding one is opening one. The shared new-terminal modal
  // does the asking, narrowed to the agents that can actually drive the orchestrator.
  const addPlanner = useCallback(() => {
    openModal('newTerminal', {
      projectId,
      only: ['claude'],
      titleKey: 'term.newPlannerTitle',
    })
  }, [openModal, projectId])

  const nodes = useRef(new Map<string, HTMLElement>())

  useEffect(() => retainOrchestratorFeed(), [])

  const subagentNodes = useAgentCanvasStore((s) => s.nodes)
  const nodeCosts = useNodeCostStore((s) => s.byNodeId)

  // Planners live app-wide (one per agent terminal, anywhere), so the snapshot is global — but the
  // board is opened from one project, and a planner from another project is noise here, not signal.
  const project = useMemo(
    () => projects.find((p) => p.id === projectId) ?? null,
    [projects, projectId],
  )
  const projectPtyIds = useMemo(() => {
    const ids = new Set<string>()
    if (!project) return ids
    // A chat delegates under its conversation's planner id, not a pty, so it counts too.
    for (const term of project.terminals) for (const id of terminalPlannerIds(term)) ids.add(id)
    return ids
  }, [project])

  const projectSubagentNodes = useMemo(
    () => subagentNodes.filter((node) => !node.plannerId || projectPtyIds.has(node.plannerId)),
    [subagentNodes, projectPtyIds],
  )

  useNodeCostPolling(projectSubagentNodes)

  const jobs = useMemo(() => {
    const native = nativeSubagentJobs(subagentNodes, nodeCosts)
    const all = native.length > 0 ? [...snapshot.jobs, ...native] : snapshot.jobs
    return all.filter((job) =>
      job.plannerId
        ? projectPtyIds.has(job.plannerId)
        : project?.defaultCwd
          ? job.cwd.startsWith(project.defaultCwd)
          : true,
    )
  }, [snapshot.jobs, subagentNodes, nodeCosts, projectPtyIds, project])
  // Every planner id these jobs could point at, so a shortcut's visibility can react to that one
  // terminal dying without depending on the whole `byPtyId` map (which changes for any terminal).
  const jobPlannerIds = useMemo(
    () => [...new Set(jobs.map((job) => job.plannerId).filter((id): id is string => id !== null))],
    [jobs],
  )
  // A sorted, joined string is a stable primitive: Zustand's default equality (Object.is) skips a
  // re-render unless the set of alive planners actually changed, unlike a freshly-built array/Set.
  const alivePlannerKey = useTerminalsStore((state) =>
    jobPlannerIds
      .filter((id) => state.byPtyId[id]?.alive)
      .sort()
      .join(','),
  )
  const alivePlannerIds = useMemo(
    () => new Set(alivePlannerKey ? alivePlannerKey.split(',') : []),
    [alivePlannerKey],
  )
  const planners = useMemo(
    () => snapshot.planners.filter((p) => projectPtyIds.has(p.id)),
    [snapshot.planners, projectPtyIds],
  )
  const groups = useMemo(() => groupPlanners(jobs, planners), [jobs, planners])
  const ownPlannerIds = useMemo(
    () => boardPlannerIds(project ?? undefined, terminal.id),
    [project, terminal.id],
  )
  const activeGroup =
    groups.find((group) => plannerKey(group) === selectedPlanner) ??
    ownPlannerIds.flatMap((id) => groups.filter((group) => group.id === id))[0] ??
    groups[0] ??
    null
  const groupJobs = useMemo(() => activeGroup?.jobs ?? [], [activeGroup])
  const spendByAgent = useMemo(
    () => aggregateAgentSpend([...groupJobs, ...(activeGroup?.superseded ?? [])]),
    [groupJobs, activeGroup],
  )
  const runs = useMemo(() => activeGroup?.runs ?? [], [activeGroup])
  const plannerId = activeGroup?.id ?? null
  // The planners of every group on screen right now — a shell of one of these stays under its own
  // tab; anything else (no planner, or one whose terminal closed) falls back to this project's cwd.
  const livePlannerIds = useMemo(
    () => new Set(groups.map((group) => group.id).filter((id): id is string => id !== null)),
    [groups],
  )
  const shells = useMemo(
    () =>
      shellsForBoard(snapshot.shells, {
        activePlannerId: plannerId,
        livePlannerIds,
        projectCwd: project?.defaultCwd ?? null,
      }),
    [snapshot.shells, plannerId, livePlannerIds, project],
  )
  const shellById = useMemo(() => new Map(shells.map((shell) => [shell.id, shell])), [shells])
  const layoutShells = useMemo<LayoutShell[]>(
    () =>
      shells.map((shell) => ({ id: shell.id, attachment: shell.attachment, status: shell.status })),
    [shells],
  )
  // Only the first image a worker's report mentions gets promoted to its own canvas card — enough
  // to surface "the thing it made" without the layout having to reflow siblings for 2nd/3rd images.
  // See `splitPromotedMedia`, shared with the inspector's own media strip.
  const promotedMediaByJobId = useMemo(() => {
    const map = new Map<string, MediaItem>()
    for (const job of groupJobs) {
      const report = job.summary.trim()
      if (!report) continue
      const { promoted } = splitPromotedMedia(extractMediaItems(report))
      if (promoted) map.set(job.id, promoted)
    }
    return map
  }, [groupJobs])
  const mediaByNodeId = useMemo(() => {
    const map = new Map<string, MediaItem>()
    for (const [jobId, item] of promotedMediaByJobId) map.set(mediaNodeId(jobId), item)
    return map
  }, [promotedMediaByJobId])
  const graph = useMemo(
    () => layoutPlannerBoard(runs, heights, plannerId, promotedMediaByJobId, layoutShells),
    [runs, heights, plannerId, promotedMediaByJobId, layoutShells],
  )
  const jobById = useMemo(() => new Map(groupJobs.map((job) => [job.id, job])), [groupJobs])
  const plannerTarget = useMemo(
    () => (plannerId ? findPlannerTerminal(projects, plannerId) : null),
    [projects, plannerId],
  )
  const inspectorTarget = useMemo((): InspectorTarget | null => {
    if (!inspecting) return null
    if (inspecting.kind === 'worker') {
      const job = jobById.get(inspecting.id)
      return job ? { kind: 'worker', job } : null
    }
    const shell = shellById.get(inspecting.id)
    return shell ? { kind: 'shell', shell } : null
  }, [inspecting, jobById, shellById])
  const selectedWorkerId = inspecting?.kind === 'worker' ? inspecting.id : null

  useEffect(() => {
    if (!inspecting) return
    if (inspecting.kind === 'worker' && !jobById.has(inspecting.id)) setInspecting(null)
    if (inspecting.kind === 'shell' && !shellById.has(inspecting.id)) setInspecting(null)
  }, [jobById, shellById, inspecting])

  // Cards grow as a worker reports more, so the column has to be re-measured; the hover bar and
  // the inspector panel are overlays and never change a node's own box.
  useLayoutEffect(() => {
    setHeights((prev) => {
      let next: Record<string, number> | null = null
      for (const [id, element] of nodes.current) {
        const measured = element.offsetHeight
        if (measured > 0 && prev[id] !== measured) {
          next = next ?? { ...prev }
          next[id] = measured
        }
      }
      return next ?? prev
    })
  }, [groupJobs, plannerId, shells])

  const activeKey = activeGroup ? plannerKey(activeGroup) : null
  const {
    board,
    world,
    moved,
    pointerOverBoard,
    fitNextLayout,
    graphRef,
    view,
    setView,
    panning,
    viewport,
    fit,
    startPan,
    movePan,
    endPan,
    zoomBy,
  } = useBoardViewport(graph, activeKey)

  const counts = activeGroup?.counts ?? emptyCounts()
  const total = groupJobs.length
  const donePercent = total === 0 ? 0 : Math.round((counts.finished / total) * 100)
  const needsAttention = useMemo(() => {
    const rows: AttentionRow[] = []
    for (const group of groups) {
      if (plannerKey(group) === activeKey) continue
      const attention = attentionOf(group.counts)
      if (attention) rows.push({ group, attention })
    }
    return rows.sort(attentionFirst)
  }, [groups, activeKey])
  // Counted from the groups so an interrupted worker whose task was sent again is not announced.
  const interruptedAll = groups.reduce((sum, group) => sum + group.counts.interrupted, 0)
  const blockedAll = jobs.filter((job) => job.status === 'blocked').length

  // With no planner there is no tab to leave the tools by, so its own tab also closes them.
  const toggleTools = () => {
    setShowsTools((shown) => !shown)
    setInspecting(null)
  }

  const openPlanner = (key: string) => {
    setShowsTools(false)
    setSelectedPlanner(key)
    // Re-selecting the active planner changes no layout dependency, so a fit armed here would
    // fire on a later graph change and undo a pan made in between.
    if (key !== activeKey) {
      moved.current = false
      fitNextLayout.current = true
    }
    setInspecting(null)
  }

  const bind = useCallback<BindNode>((id, element) => {
    if (element) nodes.current.set(id, element)
    else nodes.current.delete(id)
  }, [])

  // Selecting a worker from the rail always opens the panel, which covers the board — so there is
  // nothing to gain from panning the canvas underneath it first.
  const reveal = (id: string) => {
    setInspecting({ kind: 'worker', id })
  }

  const revealRun = (id: string) => {
    const tree = graphRef.current.trees.find((entry) => entry.id === id)
    if (!tree) return
    const size = viewport()
    moved.current = true
    setView((prev) => focusView(tree, prev, size))
  }

  const toggleRun = (id: string) => {
    const run = runs.find((entry) => entry.id === id)
    if (run) setOpenRuns((prev) => ({ ...prev, [id]: !(prev[id] ?? opensByDefault(run)) }))
    revealRun(id)
  }

  const revealPlanner =
    plannerTarget && !detached
      ? () => {
          openTerminalWorkspace(plannerTarget.projectId, plannerTarget.terminalId)
          setActiveTerminal(plannerTarget.projectId, plannerTarget.terminalId)
          requestPaneFocus(plannerTarget.terminalId)
          setActiveView('workspace')
        }
      : null

  const openWorkerMenu: WorkerMenuFn = (event, id) => {
    event.preventDefault()
    event.stopPropagation()
    setWorkerMenu({ id, x: event.clientX, y: event.clientY })
  }

  const {
    answering,
    diffText,
    diffLoading,
    shellBusy,
    runWorkerAction,
    answer,
    stopJob,
    plannerAliveFor,
    sendShortcut,
    loadDiff,
    controlShell,
    openShellInspector,
  } = useOrchestratorActions({
    projectId,
    projects,
    project,
    alivePlannerIds,
    setInspecting,
    openTerminalWorkspace,
    createTerminal,
    deleteTerminal,
    setActiveTab,
    pushToast,
    setActiveTerminal,
    setActiveView,
    requestPaneFocus,
    setInspectorPty,
    t,
  })

  return (
    <section className={styles.pane}>
      <OrchestratorHeader
        projectId={projectId}
        terminal={terminal}
        detached={detached}
        theme={theme}
        workersOnScreen={workersOnScreen}
        snapshot={snapshot}
        spendByAgent={spendByAgent}
        quotaWarnings={quotaWarnings}
        blockedAll={blockedAll}
        interruptedAll={interruptedAll}
        setPreferences={setPreferences}
        closePane={closePane}
        pushToast={pushToast}
        t={t}
      />

      <div className={styles.body}>
        <PlannerTabs
          groups={groups}
          shells={snapshot.shells}
          activeKey={showsTools ? null : activeKey}
          showsTools={showsTools}
          detached={detached}
          theme={theme}
          onSelect={openPlanner}
          onAdd={addPlanner}
          onToggleTools={toggleTools}
          t={t}
        />

        <div className={styles.stage}>
          {groups.length === 0 && shells.length === 0 ? (
            <div className={styles.emptyState} data-covered={showsTools}>
              <div className={styles.empty}>
                <p>{t('orchestrator.emptyTitle')}</p>
                <small>{t('orchestrator.emptyBody')}</small>
              </div>
            </div>
          ) : (
            <div className={styles.split} data-covered={showsTools}>
              <BoardCanvas
                board={board}
                world={world}
                moved={moved}
                pointerOverBoard={pointerOverBoard}
                view={view}
                panning={panning}
                fit={fit}
                startPan={startPan}
                movePan={movePan}
                endPan={endPan}
                zoomBy={zoomBy}
                graph={graph}
                runs={runs}
                shells={shells}
                activeGroup={activeGroup}
                jobById={jobById}
                shellById={shellById}
                mediaByNodeId={mediaByNodeId}
                inspecting={inspecting}
                setInspecting={setInspecting}
                selectedWorkerId={selectedWorkerId}
                answering={answering}
                shellBusy={shellBusy}
                shortcuts={shortcuts}
                theme={theme}
                detached={detached}
                revealPlanner={revealPlanner}
                plannerAliveFor={plannerAliveFor}
                answer={answer}
                stopJob={stopJob}
                sendShortcut={sendShortcut}
                openWorkerMenu={openWorkerMenu}
                openShellInspector={openShellInspector}
                controlShell={controlShell}
                bind={bind}
                t={t}
              />

              <SummaryRail
                summaryOpen={summaryOpen}
                setSummaryOpen={setSummaryOpen}
                activeGroup={activeGroup}
                counts={counts}
                total={total}
                donePercent={donePercent}
                snapshot={snapshot}
                runs={runs}
                openRuns={openRuns}
                selectedWorkerId={selectedWorkerId}
                needsAttention={needsAttention}
                theme={theme}
                toggleRun={toggleRun}
                reveal={reveal}
                openWorkerMenu={openWorkerMenu}
                openPlanner={openPlanner}
                t={t}
              />
            </div>
          )}
          {showsTools ? (
            <div className={styles.tools} role="tabpanel" aria-label={t('callable.title')}>
              <p>{t('callable.description')}</p>
              <Suspense fallback={null}>
                <CallableTools />
              </Suspense>
            </div>
          ) : null}
        </div>
      </div>

      {inspectorTarget && (
        <OrchestratorInspector
          target={inspectorTarget}
          projectId={projectId}
          theme={theme}
          terminalTheme={terminalTheme}
          detached={detached}
          diffText={diffText[inspectorTarget.kind === 'worker' ? inspectorTarget.job.id : '']}
          diffLoading={diffLoading.has(
            inspectorTarget.kind === 'worker' ? inspectorTarget.job.id : '',
          )}
          shortcuts={shortcuts}
          plannerAlive={
            inspectorTarget.kind === 'worker' ? plannerAliveFor(inspectorTarget.job) : true
          }
          shellBusy={
            inspectorTarget.kind === 'shell' ? shellBusy.has(inspectorTarget.shell.id) : false
          }
          canStopJob={inspectorTarget.kind === 'worker' && canStop(inspectorTarget.job)}
          onClose={() => setInspecting(null)}
          onLoadDiff={(jobId) => void loadDiff(jobId)}
          onStopJob={(jobId) => void stopJob(jobId)}
          onShortcut={(job, shortcut) => void sendShortcut(job, shortcut)}
          onShellControl={(shell, control) => void controlShell(shell, control)}
          t={t}
        />
      )}
      {workerMenu && jobById.has(workerMenu.id) ? (
        <WorkerContextMenu
          job={jobById.get(workerMenu.id)!}
          x={workerMenu.x}
          y={workerMenu.y}
          onOpen={reveal}
          onStop={(id) => void stopJob(id)}
          onRestart={(id) =>
            void runWorkerAction(() => orchestratorRestart(id), t('orchestrator.restartFailed'))
          }
          onClose={() => setWorkerMenu(null)}
        />
      ) : null}
    </section>
  )
})
