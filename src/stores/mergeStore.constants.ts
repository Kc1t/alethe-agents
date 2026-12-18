import type { MergePhase } from './mergeStore.types'

/** Phases in which a merge is already in progress — one integration at a
 *  time (see integrateWorktree). Exported so the UI (SidebarMergePanel) can
 *  disable other cards' actions while an integration is busy, without
 *  duplicating the list. */
export const MERGE_BUSY_PHASES: MergePhase[] = [
  'analyzing',
  'preparing',
  'resolving',
  'awaiting_review',
  'finalizing_commit',
  'branch_diverged',
  'rebase_attempt',
]
