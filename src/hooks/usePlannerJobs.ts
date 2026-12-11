import { useEffect, useMemo } from 'react'

import { openOrchestrationWindow, type OrchestratorJob } from '../lib/tauri'
import type { Terminal } from '../lib/types'
import { chatPlannerId } from '../stores/chatStore'
import { retainOrchestratorFeed, useOrchestratorFeedStore } from '../stores/orchestratorFeedStore'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'

export type PlannerActivity = {
  jobs: OrchestratorJob[]
  total: number
  running: number
  settled: number
  blocked: number
}

const EMPTY_IDS: string[] = []

export function plannerIdsOf(terminal: Terminal): string[] {
  if (terminal.kind === 'chat')
    return terminal.chatConversationId ? [chatPlannerId(terminal.chatConversationId)] : EMPTY_IDS
  const ids = terminal.tabs.map((tab) => tab.ptyId).filter((id): id is string => Boolean(id))
  return ids.length > 0 ? ids : EMPTY_IDS
}

export function usePlannerJobs(plannerIds: string[]): PlannerActivity {
  const key = plannerIds.join('|')
  useEffect(() => (key ? retainOrchestratorFeed() : undefined), [key])
  const snapshot = useOrchestratorFeedStore((s) => s.snapshot)
  return useMemo(() => {
    const ids = new Set(key ? key.split('|') : [])
    const jobs = (snapshot?.jobs ?? []).filter(
      (job) =>
        job.plannerId !== null &&
        ids.has(job.plannerId) &&
        !job.supersededBy &&
        job.status !== 'released',
    )
    return {
      jobs,
      total: jobs.length,
      running: jobs.filter((job) => job.status === 'running' || job.status === 'queued').length,
      settled: jobs.filter((job) => job.status === 'done').length,
      blocked: jobs.filter((job) => job.status === 'blocked' || job.pendingApproval).length,
    }
  }, [snapshot, key])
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
