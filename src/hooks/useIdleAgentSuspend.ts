import { useEffect } from 'react'

import { isOrchestratorShellPty } from '../lib/orchestrator/orchestratorShells'
import {
  IDLE_SUSPEND_CHECK_MS,
  IDLE_SUSPEND_MINUTES,
  type IdleSuspendCandidate,
  pickIdleAgentsToSuspend,
} from '../lib/pty/idleAgentSuspend'
import { ptyLastIoAt } from '../lib/pty/ptyIoClock'
import { computeVisibleFocusedPtyIds } from '../lib/pty/ptyVisibility'
import { listenMemoryRelief, suspendPty } from '../lib/tauri'
import type { OrchestratorJobStatus } from '../lib/tauri/orchestrator'
import { useOrchestratorFeedStore } from '../stores/orchestratorFeedStore'
import { useProjectsStore } from '../stores/projectsStore'
import { useTerminalsStore } from '../stores/terminalsStore'

const BUSY_JOB_STATUSES: ReadonlySet<OrchestratorJobStatus> = new Set(['queued', 'running'])

function busyPlannerPtyIds(): Set<string> {
  const jobs = useOrchestratorFeedStore.getState().snapshot?.jobs ?? []
  return new Set(
    jobs.flatMap((job) =>
      job.plannerId && BUSY_JOB_STATUSES.has(job.status) ? [job.plannerId] : [],
    ),
  )
}

export function collectIdleSuspendCandidates(): IdleSuspendCandidate[] {
  const { focused } = computeVisibleFocusedPtyIds()
  const busyPlanners = busyPlannerPtyIds()
  const runtimes = useTerminalsStore.getState().byPtyId
  const candidates: IdleSuspendCandidate[] = []
  for (const project of useProjectsStore.getState().projects) {
    for (const terminal of project.terminals) {
      if (terminal.disabled || terminal.gsdSyncViewer) continue
      for (const tab of terminal.tabs) {
        const runtime = tab.ptyId ? runtimes[tab.ptyId] : undefined
        if (!tab.ptyId || !runtime || isOrchestratorShellPty(tab.ptyId)) continue
        candidates.push({
          ptyId: tab.ptyId,
          agentType: tab.type,
          sessionId: tab.sessionId,
          focused: focused.has(tab.ptyId),
          plannerBusy: busyPlanners.has(tab.ptyId),
          status: runtime.status,
          alive: runtime.alive,
          parked: runtime.parked,
          spawnedAt: runtime.spawnedAt,
          lastIoAt: ptyLastIoAt(tab.ptyId),
        })
      }
    }
  }
  return candidates
}

/** Suspends the agents the rule picks; under memory pressure the shortest limit applies. */
export function suspendIdleAgents(options: { underPressure?: boolean } = {}): string[] {
  const minutes = useProjectsStore.getState().preferences.idleAgentSuspendMinutes
  const limit = options.underPressure ? Math.min(minutes, IDLE_SUSPEND_MINUTES.min) : minutes
  const ptyIds = pickIdleAgentsToSuspend(collectIdleSuspendCandidates(), Date.now(), limit)
  for (const ptyId of ptyIds) void suspendPty(ptyId).catch(() => false)
  return ptyIds
}

/** Checks once a minute, and at once when memory runs low, while the opt-in setting is on. */
export function useIdleAgentSuspend(hydrated: boolean): void {
  useEffect(() => {
    if (!hydrated) return
    let cancelled = false
    let unlisten: (() => void) | null = null
    const timer = window.setInterval(() => suspendIdleAgents(), IDLE_SUSPEND_CHECK_MS)
    void listenMemoryRelief(() => {
      if (!cancelled) suspendIdleAgents({ underPressure: true })
    }).then((stop) => {
      if (cancelled) stop()
      else unlisten = stop
    })
    return () => {
      cancelled = true
      window.clearInterval(timer)
      unlisten?.()
    }
  }, [hydrated])
}
