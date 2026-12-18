import { useEffect, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { openOrchestrationWindow, type OrchestratorJob } from '../lib/tauri'
import type { Terminal } from '../lib/types'
import { chatPlannerId } from '../stores/chatStore'
import { retainOrchestratorFeed, useOrchestratorFeedStore } from '../stores/orchestratorFeedStore'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'

export type PlannerActivity = {
  total: number
  running: number
  settled: number
  blocked: number
}

const EMPTY_IDS: string[] = []
const EMPTY_JOBS: readonly OrchestratorJob[] = []
const EMPTY_PLANNER_IDS: ReadonlySet<string> = new Set()

export function plannerIdsOf(terminal: Terminal): string[] {
  if (terminal.kind === 'chat')
    return terminal.chatConversationId ? [chatPlannerId(terminal.chatConversationId)] : EMPTY_IDS
  const ids = terminal.tabs.map((tab) => tab.ptyId).filter((id): id is string => Boolean(id))
  return ids.length > 0 ? ids : EMPTY_IDS
}

/** Counts the live workers these planners started; superseded and released ones are history. */
export function plannerActivityOf(
  jobs: readonly OrchestratorJob[],
  plannerIds: ReadonlySet<string>,
): PlannerActivity {
  const activity: PlannerActivity = { total: 0, running: 0, settled: 0, blocked: 0 }
  if (plannerIds.size === 0) return activity
  for (const job of jobs) {
    if (job.plannerId === null || !plannerIds.has(job.plannerId)) continue
    if (job.supersededBy || job.status === 'released') continue
    activity.total += 1
    if (job.status === 'running' || job.status === 'queued') activity.running += 1
    if (job.status === 'done') activity.settled += 1
    if (job.status === 'blocked' || job.pendingApproval) activity.blocked += 1
  }
  return activity
}

/**
 * The board is pushed several times a second while any worker runs. Selecting only these counts,
 * compared field by field, keeps every pane and sidebar row from re-rendering on each push.
 */
export function usePlannerJobs(plannerIds: string[]): PlannerActivity {
  const key = plannerIds.join('|')
  useEffect(() => (key ? retainOrchestratorFeed() : undefined), [key])
  const ids = useMemo(() => (key ? new Set(key.split('|')) : EMPTY_PLANNER_IDS), [key])
  return useOrchestratorFeedStore(
    useShallow((s) => plannerActivityOf(s.snapshot?.jobs ?? EMPTY_JOBS, ids)),
  )
}

export function openPlannerActivity(plannerIds: string[], terminalId: string): void {
  const projects = useProjectsStore.getState()
  if (!projects.preferences.enabledFeatures.agentsPanel) {
    void openOrchestrationWindow(terminalId).catch(() => {})
    return
  }
  if (!projects.preferences.rightSidebarVisible)
    projects.setPreferences({ rightSidebarVisible: true })
  useUiStore.getState().showPlannerAgents(plannerIds)
}
