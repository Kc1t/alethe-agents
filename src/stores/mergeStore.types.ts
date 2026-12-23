import type { ConflictEnv, MergeAnalysis, MergeOutcome } from '../lib/tauri'
import type { Project } from '../lib/types'

/**
 * RFC-006/007/008 — orchestration of the safe merge cycle on the frontend.
 *
 * `analyze → prepare → [conflict? spawns an ephemeral agent in a VISIBLE
 * project terminal] → agent signals "done" (awaiting_review) → manual click
 * on "Validate" → manual click on "Integrate" (commit + ff) → terminal teardown`.
 *
 * The ephemeral agent is the blueprint's only autonomous exception, but it
 * stays human-visible: it runs in a normal project Terminal (the user sees
 * it and can intervene). The provider comes from `project.conflictAgentProvider` (RFC-009).
 *
 * "Done" detection is triggered by 3 cascading layers, none of them
 * reliable on its own (see `beginResolvingWatch`): a file marker
 * (`ALETHE_RESOLVED`), the agent process exiting (`pty://exit`), and a
 * cheap fallback poll (only re-reads the marker, never calls the backend).
 * No layer validates, commits, or integrates anything on its own — they
 * only stop at `awaiting_review` and wait for human confirmation. Explicit
 * user request: the old trigger called `merge_finalize` (validate+commit+
 * integrate all together) on its own as soon as any layer fired, with no
 * human confirming whether the agent's resolution made sense — confirmed
 * live as reckless. Correctness is always decided by the backend
 * (`merge_validate`/`merge_finalize`, which sweep markers + run
 * validation), identical regardless of the provider/model quality — except
 * now they only run when the user clicks.
 */
export type MergePhase =
  | 'idle'
  | 'analyzing'
  | 'preparing'
  | 'resolving'
  /** Agent signaled "done" (ALETHE_RESOLVED marker, pty exited, or the
   *  fallback poll found the marker) — but NOTHING has been checked/
   *  validated/committed yet. Explicit user request: the old automatic
   *  3-layer trigger integrated on its own with no human confirming
   *  whether the resolution made sense (confirmed live as reckless). From
   *  here on, only a manual click on "Validate" and then "Integrate" advances the merge. */
  | 'awaiting_review'
  | 'finalizing_commit'
  | 'branch_diverged'
  | 'rebase_attempt'
  | 'merged'
  | 'failed'
  | 'terminal_error'
export type MergeState = {
  phase: MergePhase
  projectId: string | null
  repo: string | null
  analysis: MergeAnalysis | null
  env: ConflictEnv | null
  outcome: MergeOutcome | null
  error: string | null
  /** Ephemeral terminal created for the conflict agent (for teardown/reopening). */
  agentTerminalId: string | null
  /** Source worktree ID, when the merge originated from integrateWorktree —
   *  lets the UI (SidebarMergePanel) know which card corresponds to the currently active merge. */
  worktreeAgentId: string | null
  /** Reentrancy lock: true during any finalize/retry/raw-abort call in progress. */
  isFinalizing: boolean
  /** "Manual Retry" attempts since the last success — resets on merged/idle. */
  retryCount: number
  /** Reason for git's administrative lock, when that's the cause of the `failed` phase. */
  adminLockReason: string | null

  analyze: (project: Project, repo: string, source: string, target: string) => Promise<void>
  start: (
    project: Project,
    repo: string,
    source: string,
    target: string,
    worktreeAgentId?: string,
  ) => Promise<void>
  /** Only runs the Validation Pipeline (markers + tests/build) — doesn't commit or integrate. Manual gate before `finalize`. */
  validate: () => Promise<void>
  /** Actually commits and integrates — always triggered by a manual click (Integrate), never automatically. */
  finalize: () => Promise<void>
  /** Re-runs the preventive abort on the ephemeral environment and calls finalize from the top. An administrative lock doesn't increment retryCount or become a TerminalError. */
  retry: () => Promise<void>
  abort: () => Promise<void>
  /**
   * RFC-003 Phase 3 — the worktree pane's "Integrate" button: (localCopy)
   * fetches the branch from the clone → merge cycle onto the current
   * branch → success destroys the worktree and the pane. ONE integration at a time (merge.busy).
   */
  integrateWorktree: (
    project: Project,
    repo: string,
    worktreeAgentId: string,
    paneTerminalId: string,
  ) => Promise<void>
  reset: () => void
}
