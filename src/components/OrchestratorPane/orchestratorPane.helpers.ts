import type { TFunction } from '../../lib/i18n'
import type {
  Attention,
  OrchestratorRun,
  PlannerGroup,
  RunLane,
} from '../../lib/orchestrator/orchestratorRuns'
import type { OrchestratorJob } from '../../lib/tauri'

// A planner id is a terminal id, never empty, so the empty string can stand for the group of jobs
// that carry no planner at all.
export function plannerKey(group: PlannerGroup): string {
  return group.id ?? ''
}

/** A worker's conclusion is the last thing it says: its opening line is narration, not a result. */
export function latestLine(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  return lines[lines.length - 1] ?? ''
}

/** A live worker still holds a slot, so stopping it means something; native subagents have none. */
export function canStop(job: OrchestratorJob): boolean {
  return (
    !job.native && (job.status === 'queued' || job.status === 'running' || job.status === 'blocked')
  )
}

export function laneTitle(lane: RunLane, t: TFunction): string | undefined {
  if (lane === 'interrupted') return t('orchestrator.interruptedTitle')
  if (lane === 'blocked') return t('orchestrator.blockedTitle')
  return undefined
}

// A finished run folds itself away; anything still live or still needing you opens on its own.
export function opensByDefault(run: OrchestratorRun): boolean {
  return run.state !== 'finished'
}

export type AttentionRow = { group: PlannerGroup; attention: Attention }

// Blocked first: a failure is already over, a blocked worker is still holding a slot.
export function attentionFirst(a: AttentionRow, b: AttentionRow): number {
  return Number(b.attention.lane === 'blocked') - Number(a.attention.lane === 'blocked')
}
