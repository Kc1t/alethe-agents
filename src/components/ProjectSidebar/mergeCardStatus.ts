import type { MessageKey } from '../../lib/i18n'
import type { MergePhase } from '../../stores/mergeStore'

/** Stages of the GSD Planning Completion Gate (opt-in via
 *  `gsdWatcherEnabled`) — `hidden`/`checking` never show up in the list,
 *  only `ready`/`failed`. `failed` means "planning says complete, but the
 *  automatic check (real diff or validation) didn't confirm it" — shown,
 *  never hidden, because hiding a real problem is worse than showing it. */
export type GateStage = 'hidden' | 'checking' | 'ready' | 'failed' | 'unverified'
export type GateResult = { stage: GateStage; detail?: string }

/** Derives the card's label/tone from mergeStore's real phase — only the
 *  card whose worktreeAgentId matches the active merge shows progress; the
 *  others stay neutral ("ready for review"), without promising any
 *  validation that hasn't run yet. */
type CardStatus = { key: MessageKey; tone: 'working' | 'waiting' | 'offline' | 'stopped' }

function statusInfo(phase: MergePhase, isActive: boolean): CardStatus {
  if (!isActive) return { key: 'merge.statusReady' as const, tone: 'stopped' as const }
  switch (phase) {
    case 'analyzing':
    case 'preparing':
      return { key: 'merge.statusPreparing' as const, tone: 'waiting' as const }
    case 'resolving':
      return { key: 'merge.statusResolving' as const, tone: 'waiting' as const }
    case 'awaiting_review':
      return { key: 'merge.statusAwaitingReview' as const, tone: 'waiting' as const }
    case 'finalizing_commit':
      return { key: 'merge.statusFinalizing' as const, tone: 'waiting' as const }
    case 'branch_diverged':
    case 'rebase_attempt':
      return { key: 'merge.statusRebasing' as const, tone: 'waiting' as const }
    case 'merged':
      return { key: 'merge.statusMerged' as const, tone: 'working' as const }
    case 'failed':
    case 'terminal_error':
      return { key: 'merge.statusBlocked' as const, tone: 'offline' as const }
    default:
      return { key: 'merge.statusReady' as const, tone: 'stopped' as const }
  }
}

/** Same decision that used to be computed inline in the render `.map()` —
 *  extracted so it can be reused both by the tree's compact row (MergeTree)
 *  and by the detail popup's tag (MergeCenterModal), without duplicating the logic. */
export function deriveCardStatus(
  gate: GateResult | undefined,
  isCardActive: boolean,
  mergePhase: MergePhase,
): CardStatus {
  if (!isCardActive && gate?.stage === 'failed') {
    return { key: 'merge.statusGateFailed', tone: 'offline' }
  }
  if (!isCardActive && gate?.stage === 'unverified') {
    return { key: 'merge.statusUnverified', tone: 'waiting' }
  }
  return statusInfo(mergePhase, isCardActive)
}
