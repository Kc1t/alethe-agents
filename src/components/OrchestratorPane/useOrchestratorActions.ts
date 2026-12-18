import { type Dispatch, type SetStateAction, useState } from 'react'

import type { TFunction } from '../../lib/i18n'
import { findPlannerTerminal } from '../../lib/orchestrator/orchestratorRuns'
import {
  ptyIdOfShell,
  type ShellControl,
  shellTerminalPlan,
} from '../../lib/orchestrator/orchestratorShells'
import { renderShortcut } from '../../lib/orchestrator/orchestratorShortcuts'
import {
  orchestratorAnswer,
  orchestratorCancelJob,
  type OrchestratorDecision,
  type OrchestratorJob,
  orchestratorJobDiff,
  type OrchestratorShell,
  orchestratorShellRemove,
  orchestratorShellRestart,
  orchestratorShellStop,
} from '../../lib/tauri'
import type { OrchestratorShortcut, Project } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useUiStore } from '../../stores/uiStore'
import { writePtyChunked } from '../XTermView/terminalWrite'
import type { BoardInspecting } from './BoardCanvas'

type ProjectsActions = ReturnType<typeof useProjectsStore.getState>
type UiActions = ReturnType<typeof useUiStore.getState>

export type OrchestratorActionsDeps = {
  projectId: string
  projects: Project[]
  project: Project | null
  alivePlannerIds: ReadonlySet<string>
  setInspecting: Dispatch<SetStateAction<BoardInspecting>>
  openTerminalWorkspace: ProjectsActions['openTerminalWorkspace']
  createTerminal: ProjectsActions['createTerminal']
  deleteTerminal: ProjectsActions['deleteTerminal']
  setActiveTab: ProjectsActions['setActiveTab']
  pushToast: UiActions['pushToast']
  setActiveTerminal: UiActions['setActiveTerminal']
  setActiveView: UiActions['setActiveView']
  requestPaneFocus: UiActions['requestPaneFocus']
  setInspectorPty: UiActions['setInspectorPty']
  t: TFunction
}

export type OrchestratorActions = {
  answering: ReadonlySet<string>
  diffText: Record<string, string>
  diffLoading: ReadonlySet<string>
  shellBusy: ReadonlySet<string>
  runWorkerAction: (action: () => Promise<unknown>, failure: string) => Promise<void>
  answer: (jobId: string, decision: OrchestratorDecision) => Promise<void>
  stopJob: (jobId: string) => Promise<void>
  plannerAliveFor: (job: OrchestratorJob) => boolean
  sendShortcut: (job: OrchestratorJob, shortcut: OrchestratorShortcut) => Promise<void>
  loadDiff: (jobId: string) => Promise<void>
  controlShell: (shell: OrchestratorShell, control: ShellControl) => Promise<void>
  openShellInspector: (shell: OrchestratorShell) => void
}

/** What the board does to workers and shells: answer, stop, steer, diff, and open their views. */
export function useOrchestratorActions({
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
}: OrchestratorActionsDeps): OrchestratorActions {
  const [answering, setAnswering] = useState<ReadonlySet<string>>(() => new Set())
  const [diffText, setDiffText] = useState<Record<string, string>>({})
  const [diffLoading, setDiffLoading] = useState<ReadonlySet<string>>(() => new Set())
  const [shellBusy, setShellBusy] = useState<ReadonlySet<string>>(() => new Set())

  const runWorkerAction = async (action: () => Promise<unknown>, failure: string) => {
    try {
      await action()
    } catch (error) {
      pushToast({ title: failure, body: error instanceof Error ? error.message : String(error) })
    }
  }

  const answer = async (jobId: string, decision: OrchestratorDecision) => {
    if (answering.has(jobId)) return
    setAnswering((prev) => new Set(prev).add(jobId))
    try {
      await orchestratorAnswer(jobId, decision)
    } catch (error) {
      pushToast({
        title: t('orchestrator.answerFailed'),
        body: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setAnswering((prev) => {
        const next = new Set(prev)
        next.delete(jobId)
        return next
      })
    }
  }

  const stopJob = async (jobId: string) => {
    try {
      await orchestratorCancelJob(jobId)
    } catch (error) {
      pushToast({
        title: t('orchestrator.stopFailed'),
        body: error instanceof Error ? error.message : String(error),
      })
    }
  }

  // Whether the terminal this job's agent runs in is still alive, independent of the job's own
  // status — a finished worker's planner can easily have moved on to another terminal by then.
  // Backed by the subscribed `alivePlannerIds` above, so a planner dying while its jobs sit idle
  // still hides its shortcuts instead of leaving stale buttons pointed at a dead terminal.
  const plannerAliveFor = (job: OrchestratorJob): boolean =>
    job.plannerId ? alivePlannerIds.has(job.plannerId) : false

  // The instruction is typed into the planner's input and left there: the person edits it and sends.
  const sendShortcut = async (job: OrchestratorJob, shortcut: OrchestratorShortcut) => {
    const target = job.plannerId ? findPlannerTerminal(projects, job.plannerId) : null
    const alive = plannerAliveFor(job)
    if (!target || !alive || !job.plannerId) {
      pushToast({ title: t('orchestrator.noPlannerForShortcuts'), body: '' })
      return
    }
    setInspecting(null)
    openTerminalWorkspace(target.projectId, target.terminalId)
    setActiveTerminal(target.projectId, target.terminalId)
    requestPaneFocus(target.terminalId)
    setActiveView('workspace')
    await writePtyChunked(
      job.plannerId,
      renderShortcut(shortcut, job, project?.defaultCwd ?? null),
      true,
    )
  }

  const loadDiff = async (jobId: string) => {
    if (diffText[jobId] !== undefined || diffLoading.has(jobId)) return
    setDiffLoading((prev) => new Set(prev).add(jobId))
    try {
      const text = await orchestratorJobDiff(jobId)
      setDiffText((prev) => ({ ...prev, [jobId]: text }))
    } catch (error) {
      pushToast({
        title: t('orchestrator.diffFailed'),
        body: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setDiffLoading((prev) => {
        const next = new Set(prev)
        next.delete(jobId)
        return next
      })
    }
  }

  // The check spans every project, not just the one on screen: a shell's live terminal tab can sit
  // in a project other than this one, and reusing it there beats opening a second view of the same
  // PTY here. Only when no live view exists anywhere does cleanup/creation stay scoped to this
  // project, since that is the board the person is acting from.
  const planShellTerminal = (shell: OrchestratorShell) => {
    const isLive = (ptyId: string) => useTerminalsStore.getState().byPtyId[ptyId]?.alive ?? false
    for (const proj of projects) {
      const candidate = shellTerminalPlan(proj.terminals, shell, isLive)
      if (candidate.action === 'reuse') return { plan: candidate, ownerProjectId: proj.id }
    }
    return {
      plan: shellTerminalPlan(project?.terminals ?? [], shell, isLive),
      ownerProjectId: projectId,
    }
  }

  // A view onto the running shell, never a new one — except a tab left over from a view that
  // outlived its PTY (e.g. across an app restart) never comes back on its own (`viewGone` in
  // useXtermSession), so it is dropped in favor of a fresh tab rather than reused dead. Opening the
  // terminal tab always closes the panel first — one process, one view.
  const openShellTerminal = (shell: OrchestratorShell) => {
    setInspecting(null)
    const { plan, ownerProjectId } = planShellTerminal(shell)
    let terminalId: string
    if (plan.action === 'reuse') {
      terminalId = plan.terminalId
      setActiveTab(ownerProjectId, terminalId, plan.tabId)
      // An existing terminal may live in a workspace tab other than the one on screen, so it has to
      // be brought into view. A freshly created one must NOT go through here: `createTerminal`
      // already put it in the project's container, and opening a workspace tab for it as well would
      // show the same shell twice — once in the grid the person is looking at, once in a new tab.
      openTerminalWorkspace(ownerProjectId, terminalId)
    } else {
      if (plan.staleTerminalId) deleteTerminal(ownerProjectId, plan.staleTerminalId)
      terminalId = createTerminal(ownerProjectId, {
        name: shell.name,
        cwd: shell.cwd,
        firstTab: { type: 'shell', cwd: shell.cwd, ptyId: shell.ptyId },
      }).id
    }
    setActiveTerminal(ownerProjectId, terminalId)
    requestPaneFocus(terminalId)
    setActiveView('workspace')
  }

  const controlShell = async (shell: OrchestratorShell, control: ShellControl) => {
    if (control === 'openTerminal') {
      openShellTerminal(shell)
      return
    }
    if (shellBusy.has(shell.id)) return
    setShellBusy((prev) => new Set(prev).add(shell.id))
    try {
      if (control === 'stop') await orchestratorShellStop(shell.id)
      else if (control === 'remove') {
        await orchestratorShellRemove(shell.id)
        useTerminalsStore.getState().unregister(ptyIdOfShell(shell.id))
      } else await orchestratorShellRestart(shell.id)
    } catch (error) {
      pushToast({
        title: t('orchestrator.shell.failed'),
        body: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setShellBusy((prev) => {
        const next = new Set(prev)
        next.delete(shell.id)
        return next
      })
    }
  }

  // Respects the one-process-one-view rule: a shell already attached to a live terminal in any
  // project activates that tab instead of opening the panel, so a detached shell whose view sits
  // outside the project on screen is still found instead of getting a second, duplicate view.
  const openShellInspector = (shell: OrchestratorShell) => {
    const { plan } = planShellTerminal(shell)
    if (plan.action === 'reuse') {
      openShellTerminal(shell)
      return
    }
    // Claimed here rather than in the panel: a child's effect runs before its parent's, so the
    // terminal inside the panel would ask whether it is on screen before the panel could answer —
    // and open without the shell's scrollback. The panel re-asserts it and clears it on close.
    setInspectorPty(shell.ptyId)
    setInspecting({ kind: 'shell', id: shell.id })
  }

  return {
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
  }
}
