import type { PtyStatus } from '../types'

/** Agents whose tab resumes its conversation from `sessionId` after the process is gone. */
export const RESUMABLE_AGENT_TYPES: readonly string[] = ['claude', 'codex']
export const IDLE_SUSPEND_SPAWN_GRACE_MS = 2 * 60_000
export const IDLE_SUSPEND_CHECK_MS = 60_000
export const IDLE_SUSPEND_MINUTES = { min: 5, max: 240, step: 5, suggested: 15 } as const

const MINUTE_MS = 60_000

export type IdleSuspendCandidate = {
  ptyId: string
  agentType: string
  sessionId?: string
  /**
   * On screen, focused, or kept streaming in a hidden workspace tab (the resource supervisor's
   * notion of visible); such a pane is never suspended under the user.
   */
  visible: boolean
  /** A planner waits on its running or blocked workers, so it looks idle without being idle. */
  plannerBusy: boolean
  /** Its output ends on a menu waiting for the user, like a permission prompt. */
  awaitingChoice: boolean
  status?: PtyStatus
  alive: boolean
  parked: boolean
  spawnedAt: number
  lastIoAt?: number
}

/** Off (0) unless a valid minute count was saved; snapped into the allowed range. */
export function normalizeIdleAgentSuspendMinutes(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  const { min, max, step } = IDLE_SUSPEND_MINUTES
  return Math.min(max, Math.max(min, Math.round(value / step) * step))
}

/** The agent tabs to suspend now; `idleMinutes` of 0 means the setting is off. */
export function pickIdleAgentsToSuspend(
  candidates: readonly IdleSuspendCandidate[],
  now: number,
  idleMinutes: number,
): string[] {
  if (idleMinutes <= 0) return []
  const idleMs = idleMinutes * MINUTE_MS
  return candidates
    .filter(
      (candidate) =>
        RESUMABLE_AGENT_TYPES.includes(candidate.agentType) &&
        Boolean(candidate.sessionId) &&
        candidate.alive &&
        !candidate.parked &&
        !candidate.visible &&
        !candidate.plannerBusy &&
        !candidate.awaitingChoice &&
        candidate.status !== 'working' &&
        now - candidate.spawnedAt >= IDLE_SUSPEND_SPAWN_GRACE_MS &&
        now - (candidate.lastIoAt ?? candidate.spawnedAt) >= idleMs,
    )
    .map((candidate) => candidate.ptyId)
}
