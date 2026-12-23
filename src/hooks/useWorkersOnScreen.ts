import { useEffect, useRef } from 'react'

import { DEFAULT_GRID_ID } from '../lib/layout/projectGrids'
import { findPlannerTerminal } from '../lib/orchestrator/orchestratorRuns'
import {
  MAX_WORKER_PANES,
  paneCellId,
  WORKER_CLOSE_DELAY_MS,
} from '../lib/orchestrator/workersOnScreen'
import type { OrchestratorJob, OrchestratorSnapshot } from '../lib/tauri'
import type { Project, Terminal } from '../lib/types'
import { retainOrchestratorFeed, useOrchestratorFeedStore } from '../stores/orchestratorFeedStore'
import { type ProjectsState, useProjectsStore } from '../stores/projectsStore'
import { collectGroupProjectIds } from '../stores/projectsStore.migrations'
import { useUiStore } from '../stores/uiStore'

type Takeover = { fullscreenContainerId: string | null; isolatedPaneId: string | null }

type Timers = Map<string, ReturnType<typeof setTimeout>>

function workerPanes(project: Project): Terminal[] {
  return project.terminals.filter((terminal) => terminal.kind === 'worker')
}

function usableProjectId(state: ProjectsState, projectId: string | null): string | null {
  const project = projectId ? state.projects.find((entry) => entry.id === projectId) : undefined
  return project && project.mode !== 'agentSandbox' ? project.id : null
}

function fallbackProjectId(state: ProjectsState): string | null {
  return (
    usableProjectId(state, state.activeProjectId) ??
    state.workspace.containers
      .map((container) => usableProjectId(state, container.projectId))
      .find((id): id is string => id !== null) ??
    null
  )
}

function showPlanner(project: Project, planner: Terminal): void {
  const state = useProjectsStore.getState()
  const cellId = paneCellId(project.paneGroups, planner.id)
  const groupId = state.workspace.activeGroupId
  const inScope = !groupId || collectGroupProjectIds(groupId, state.groups).has(project.id)
  const container = state.workspace.containers.find((entry) => entry.projectId === project.id)
  if (inScope && container?.paneIds.includes(cellId)) return
  if (inScope && container) state.openPane(project.id, cellId)
  else state.openProjectGrid(project.id, planner.gridId ?? DEFAULT_GRID_ID)
}

function fillScreenWith(projectId: string, takeovers: Map<string, Takeover>): void {
  const state = useProjectsStore.getState()
  const container = state.workspace.containers.find((entry) => entry.projectId === projectId)
  if (container?.collapsed) state.setContainerCollapsed(projectId, false)
  const { fullscreenContainerId, isolatedPaneId } = state.preferences
  const covered =
    fullscreenContainerId === projectId
      ? isolatedPaneId !== null
      : fullscreenContainerId !== null || state.workspace.containers.length > 1
  if (container && covered) {
    if (!takeovers.has(projectId)) {
      takeovers.set(projectId, { fullscreenContainerId, isolatedPaneId })
    }
    state.setFullscreenContainer(projectId)
  }
  const ui = useUiStore.getState()
  if (ui.activeView !== 'workspace') ui.setActiveView('workspace')
}

function openWorkerPane(job: OrchestratorJob, takeovers: Map<string, Takeover>): void {
  if (job.native || job.status === 'released') return
  const state = useProjectsStore.getState()
  const planner = job.plannerId ? findPlannerTerminal(state.projects, job.plannerId) : null
  const projectId = planner ? usableProjectId(state, planner.projectId) : fallbackProjectId(state)
  const project = state.projects.find((entry) => entry.id === projectId)
  if (!project) return
  const panes = workerPanes(project)
  if (panes.length >= MAX_WORKER_PANES || panes.some((pane) => pane.workerJobId === job.id)) return
  const plannerTerminal = planner
    ? project.terminals.find((terminal) => terminal.id === planner.terminalId)
    : undefined
  if (plannerTerminal) showPlanner(project, plannerTerminal)
  state.createWorkerPane(project.id, job.id, job.cwd, {
    plannerTerminalId: plannerTerminal?.id,
    gridId: plannerTerminal?.gridId,
  })
  fillScreenWith(project.id, takeovers)
}

function closeReleased(snapshot: OrchestratorSnapshot, timers: Timers): void {
  const released = new Set(
    snapshot.jobs.filter((job) => job.status === 'released').map((job) => job.id),
  )
  if (released.size === 0) return
  for (const project of useProjectsStore.getState().projects) {
    for (const pane of workerPanes(project)) {
      if (!pane.workerJobId || !released.has(pane.workerJobId) || timers.has(pane.id)) continue
      timers.set(
        pane.id,
        setTimeout(() => {
          timers.delete(pane.id)
          const state = useProjectsStore.getState()
          const owner = state.projects.find((entry) =>
            entry.terminals.some((terminal) => terminal.id === pane.id),
          )
          if (owner) state.deleteTerminal(owner.id, pane.id)
        }, WORKER_CLOSE_DELAY_MS),
      )
    }
  }
}

function endTakeovers(state: ProjectsState, takeovers: Map<string, Takeover>): void {
  for (const [projectId, previous] of takeovers) {
    const project = state.projects.find((entry) => entry.id === projectId)
    if (project && workerPanes(project).length > 0) continue
    takeovers.delete(projectId)
    if (state.preferences.fullscreenContainerId !== projectId) continue
    const isolated = previous.isolatedPaneId
    const isolatedExists =
      isolated !== null &&
      state.projects.some((entry) => entry.terminals.some((terminal) => terminal.id === isolated))
    if (isolatedExists) state.setFullscreenPane(isolated)
    else state.setFullscreenContainer(previous.fullscreenContainerId)
  }
}

export function useWorkersOnScreen(): void {
  const hydrated = useProjectsStore((state) => state.hydrated)
  const enabled = useProjectsStore((state) => state.preferences.workersOnScreen)
  const snapshot = useOrchestratorFeedStore((state) => state.snapshot)
  const known = useRef<Set<string> | null>(null)
  const timers = useRef<Timers>(new Map())
  const takeovers = useRef(new Map<string, Takeover>())

  useEffect(() => (hydrated ? retainOrchestratorFeed() : undefined), [hydrated])

  // Jobs already listed when the mode turns on stay on the board.
  useEffect(() => {
    const current = useOrchestratorFeedStore.getState().snapshot
    known.current = enabled && current ? new Set(current.jobs.map((job) => job.id)) : null
  }, [enabled])

  useEffect(() => {
    if (!hydrated || !snapshot) return
    closeReleased(snapshot, timers.current)
    if (!enabled) return
    if (known.current) {
      for (const job of snapshot.jobs) {
        if (!known.current.has(job.id)) openWorkerPane(job, takeovers.current)
      }
    }
    known.current = new Set(snapshot.jobs.map((job) => job.id))
  }, [hydrated, enabled, snapshot])

  useEffect(
    () =>
      useProjectsStore.subscribe((state, previous) => {
        if (state.projects !== previous.projects && takeovers.current.size > 0) {
          endTakeovers(state, takeovers.current)
        }
      }),
    [],
  )

  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) clearTimeout(timer)
      pending.clear()
    }
  }, [])
}

export function WorkersOnScreenBridge(): null {
  useWorkersOnScreen()
  return null
}
