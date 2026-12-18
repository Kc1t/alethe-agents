import { create } from 'zustand'

import { getLocale, translate } from '../lib/i18n'
import {
  gitStatus,
  killPtyTree,
  mergeAbort,
  mergeAnalyze,
  mergeFinalize,
  mergeForceCleanup,
  mergePreflightAbort,
  mergePrepare,
  mergeRebaseOntoTarget,
  mergeValidate,
  worktreeCommitPending,
  worktreeFetchBranch,
  worktreeRemove,
} from '../lib/tauri'
import { MERGE_BUSY_PHASES } from './mergeStore.constants'
import { conflictPrompt, providerArgs } from './mergeStore.prompts'
import type { MergeState } from './mergeStore.types'
import { beginResolvingWatch, reopenAgentTerminal, stopResolvingWatch } from './mergeStore.watch'
import { useProjectsStore } from './projectsStore'
import { useUiStore } from './uiStore'

export { MERGE_BUSY_PHASES } from './mergeStore.constants'
export type { MergePhase } from './mergeStore.types'

function toast(title: string, body: string) {
  useUiStore.getState().pushToast({ title, body })
}

function t(key: Parameters<typeof translate>[1], params?: Record<string, string | number>) {
  return translate(getLocale(), key, params)
}

function adminLockReasonFrom(message: string): string | null {
  const match = message.match(/admin_locked:(.*)$/s)
  return match ? match[1] : null
}

export const useMergeStore = create<MergeState>((set, get) => ({
  phase: 'idle',
  projectId: null,
  repo: null,
  analysis: null,
  env: null,
  outcome: null,
  error: null,
  agentTerminalId: null,
  worktreeAgentId: null,
  isFinalizing: false,
  retryCount: 0,
  adminLockReason: null,

  analyze: async (project, repo, source, target) => {
    set({ phase: 'analyzing', projectId: project.id, repo, analysis: null, error: null })
    try {
      const analysis = await mergeAnalyze(repo, source, target, project.id)
      set({ phase: 'idle', analysis })
    } catch (err) {
      set({ phase: 'failed', error: String(err) })
    }
  },

  start: async (project, repo, source, target, worktreeAgentId) => {
    stopResolvingWatch()
    set({
      phase: 'preparing',
      projectId: project.id,
      repo,
      env: null,
      outcome: null,
      error: null,
      agentTerminalId: null,
      worktreeAgentId: worktreeAgentId ?? null,
      isFinalizing: false,
      retryCount: 0,
      adminLockReason: null,
    })
    try {
      const env = await mergePrepare(repo, source, target, project.id)
      set({ env })
      if (env.clean) {
        // No conflict: validate and integrate directly, no agent needed.
        await get().finalize()
        return
      }
      // Conflict: spawn the ephemeral agent in a visible project terminal.
      const provider = project.conflictAgentProvider ?? 'claude'
      const model = project.conflictAgentModel
      const terminal = useProjectsStore.getState().createTerminal(project.id, {
        name: `merge ${env.id.slice(0, 6)}`,
        cwd: env.path,
        firstTab: {
          type: provider,
          cwd: env.path,
          extraArgs: providerArgs(model),
          initialInput: conflictPrompt(getLocale()),
        },
        ephemeralConflictAgent: true,
      })
      set({ phase: 'resolving', agentTerminalId: terminal.id })
      beginResolvingWatch(env, terminal.id)
      toast(t('merge.conflictTitle'), t('merge.conflictBody', { count: env.conflicts.length }))
    } catch (err) {
      set({ phase: 'failed', error: String(err) })
    }
  },

  validate: async () => {
    const { repo, env, projectId, isFinalizing } = get()
    if (!repo || !env || isFinalizing) return
    set({ isFinalizing: true, outcome: null, error: null })
    try {
      const project = useProjectsStore.getState().projects.find((p) => p.id === projectId)
      const commands = project?.validationCommands ?? []
      const outcome = await mergeValidate(repo, env.id, commands)
      set({ outcome, isFinalizing: false })
      if (outcome.stage === 'validated') {
        if (outcome.validationRan) {
          toast(t('merge.validationPassedTitle'), t('merge.validationPassedBody'))
        } else {
          toast(t('merge.validationUnverifiedTitle'), t('merge.validationUnverifiedBody'))
        }
      } else {
        toast(t('merge.blockedTitle', { stage: outcome.stage }), outcome.output.slice(0, 300))
      }
    } catch (err) {
      set({ isFinalizing: false })
      toast(t('merge.blockedTitle', { stage: 'validate' }), String(err).slice(0, 300))
    }
  },

  finalize: async () => {
    const { repo, env, projectId, agentTerminalId, isFinalizing } = get()
    if (!repo || !env || isFinalizing) return

    stopResolvingWatch()
    set({ isFinalizing: true, outcome: null, error: null, phase: 'finalizing_commit' })

    // Kill the agent's process BEFORE calling the backend: if the merge
    // succeeds, `merge_finalize` (Rust) does `git worktree remove --force`
    // right away, in the SAME call — without this, the folder that's still
    // the agent process's cwd gets deleted while it's potentially still
    // alive in there (same root cause already fixed in Reject/
    // integrateWorktree: on Windows, deleting a folder with a live process
    // as its cwd fails/corrupts state — confirmed live: terminal
    // "restarted without a session" after the merge). `killPtyTree` really
    // waits for the tree to die, unlike the fire-and-forget `killPty` that `deleteTerminal` fires on its own.
    if (projectId && agentTerminalId) {
      const terminal = useProjectsStore
        .getState()
        .projects.find((p) => p.id === projectId)
        ?.terminals.find((term) => term.id === agentTerminalId)
      const ptyIds = (terminal?.tabs ?? [])
        .map((tab) => tab.ptyId)
        .filter((id): id is string => Boolean(id))
      await Promise.all(ptyIds.map((id) => killPtyTree(id).catch(() => [])))
    }

    try {
      const project = useProjectsStore.getState().projects.find((p) => p.id === projectId)
      const commands = project?.validationCommands ?? []
      const outcome = await mergeFinalize(
        repo,
        env.id,
        commands,
        project?.healthCheckCommand,
        project?.healthCheckPath,
      )

      if (outcome.merged) {
        stopResolvingWatch()
        // The ephemeral agent is DISPOSABLE by design ("spawns, resolves,
        // dies") — it never relocates to a new branch or tries to keep a
        // session (that's `mergePostAction`, an option for the REAL work
        // agent applied in `integrateWorktree`/`paneTerminalId`, not here).
        // Applying relocate to this disposable terminal already caused a
        // ghost card in the Merge Center (it got a real worktreeAgentId
        // without being a real agent worktree).
        if (projectId && agentTerminalId) {
          useProjectsStore.getState().deleteTerminal(projectId, agentTerminalId)
        }
        set({
          phase: 'merged',
          outcome,
          env: null,
          agentTerminalId: null,
          isFinalizing: false,
          retryCount: 0,
          adminLockReason: null,
        })
        toast(t('merge.mergedTitle'), outcome.output)
        // Post-merge honesty: auto-merging clean branches stays automatic
        // (deliberate decision), but it can't pretend to have checked
        // something it didn't — warns when it integrated with no
        // validation command configured.
        if (!outcome.validationRan) {
          toast(t('merge.mergedUnverifiedTitle'), t('merge.mergedUnverifiedBody'))
        }
        // Shield Layer 4 (warning, never blocked the merge above) — only
        // present if the project had `healthCheckCommand` configured.
        if (outcome.healthProbe) {
          const hp = outcome.healthProbe
          toast(
            hp.responded ? t('merge.healthProbePassedTitle') : t('merge.healthProbeFailedTitle'),
            hp.responded
              ? t('merge.healthProbePassedBody', {
                  ms: hp.elapsedMs,
                  status: String(hp.statusCode ?? '—'),
                })
              : t('merge.healthProbeFailedBody', {
                  ms: hp.elapsedMs,
                  output: hp.outputTail.slice(0, 240),
                }),
          )
        }
        // Shield Layer 3 (warning, never blocked the merge above) —
        // informs after integration, for the user's later review.
        if (outcome.contractWarnings.length > 0) {
          toast(
            t('merge.contractWarningsTitle', { count: outcome.contractWarnings.length }),
            outcome.contractWarnings
              .map((w) => `${w.call.pathPattern} (${w.call.file}:${w.call.line})`)
              .join('\n'),
          )
        }
        return
      }

      if (outcome.stage === 'nothing_to_integrate') {
        // Honest instead of faking success (real bug fixed in the backend,
        // see `conflict_resolution.rs`): the branch had no changes relative
        // to the target — nothing was committed, `main` doesn't advance.
        // It's not an error worth retrying (there's no "retry" that fixes
        // "nothing to do"), so it doesn't turn into `phase: 'failed'` — it
        // just informs and cleans up the ephemeral conflict agent (if that
        // was the case). The REAL agent's worktree/terminal
        // (`integrateWorktree` flow) stays intact — `phase` doesn't become
        // `'merged'`, so cleanup over there doesn't even run, leaving the
        // user to decide (the card stays visible for them to reject/investigate).
        stopResolvingWatch()
        if (projectId && agentTerminalId) {
          useProjectsStore.getState().deleteTerminal(projectId, agentTerminalId)
        }
        set({
          phase: 'idle',
          outcome,
          env: null,
          agentTerminalId: null,
          isFinalizing: false,
          retryCount: 0,
          adminLockReason: null,
        })
        toast(t('merge.nothingToIntegrateTitle'), t('merge.nothingToIntegrateBody'))
        return
      }

      if (outcome.stage === 'branch_diverged') {
        stopResolvingWatch()
        set({ phase: 'rebase_attempt', outcome, isFinalizing: true })
        try {
          const rebased = await mergeRebaseOntoTarget(repo, env.id)
          if (rebased.stage === 'rebase_ok') {
            set({ isFinalizing: false })
            await get().finalize()
            return
          }
          if (rebased.stage === 'rebase_conflict') {
            set({ phase: 'resolving', outcome: rebased, isFinalizing: false })
            reopenAgentTerminal(set, get, rebased.output)
            toast(t('merge.conflictTitle'), rebased.output.slice(0, 300))
            return
          }
          // rebase_failed — git execution error/full disk/etc.
          set({ phase: 'failed', outcome: rebased, error: rebased.output, isFinalizing: false })
          toast(t('merge.blockedTitle', { stage: rebased.stage }), rebased.output.slice(0, 300))
        } catch (err) {
          set({ phase: 'failed', error: String(err), isFinalizing: false })
        }
        return
      }

      const verificationFailedStages = new Set(['conflict_markers', 'unmerged'])
      if (verificationFailedStages.has(outcome.stage) || outcome.stage.startsWith('validation:')) {
        set({ phase: 'resolving', outcome, isFinalizing: false })
        reopenAgentTerminal(set, get, outcome.output)
        toast(t('merge.blockedTitle', { stage: outcome.stage }), outcome.output.slice(0, 300))
        return
      }

      // target_not_checked_out, integration (non-divergence), and any
      // other unmapped stage: a hard error recoverable via Manual Retry.
      stopResolvingWatch()
      set({ phase: 'failed', outcome, isFinalizing: false })
      toast(t('merge.blockedTitle', { stage: outcome.stage }), outcome.output.slice(0, 300))
    } catch (err) {
      const message = String(err)
      const adminLockReason = adminLockReasonFrom(message)
      stopResolvingWatch()
      set({
        phase: 'failed',
        error: message,
        isFinalizing: false,
        adminLockReason,
      })
      toast(t('merge.blockedTitle', { stage: 'finalize' }), message.slice(0, 300))
    }
  },

  retry: async () => {
    const { repo, env, isFinalizing, phase } = get()
    if (!repo || !env || isFinalizing || phase !== 'failed') return
    set({ isFinalizing: true, error: null })
    try {
      await mergePreflightAbort(repo, env.id)
    } catch (err) {
      const message = String(err)
      const adminLockReason = adminLockReasonFrom(message)
      if (adminLockReason) {
        // Administrative lock detected during the preventive abort — go
        // back to Failed with the reason, does NOT increment retryCount, does NOT become a TerminalError.
        set({ phase: 'failed', isFinalizing: false, error: message, adminLockReason })
      } else {
        // Generic error in the preventive abort = real environment corruption.
        set({ phase: 'terminal_error', isFinalizing: false, error: message })
      }
      return
    }
    set({ retryCount: get().retryCount + 1, adminLockReason: null, isFinalizing: false })
    await get().finalize()
  },

  integrateWorktree: async (project, repo, worktreeAgentId, paneTerminalId) => {
    if (MERGE_BUSY_PHASES.includes(get().phase)) {
      toast(t('merge.busyTitle'), t('merge.busy'))
      return
    }
    try {
      // git merge only moves commits — if the agent wrote files and never
      // committed, its branch has nothing new relative to the target and
      // the whole integration turns into a silent no-op (reports
      // "complete" without moving anything — real bug, confirmed live).
      // Automatically commits whatever is pending before proceeding; a no-op on an already-clean worktree.
      await worktreeCommitPending(repo, worktreeAgentId)
      // LocalCopy: the branch lives in the clone — bring it into the main repo first.
      // (In gitWorktree mode this is a no-op on the backend.)
      await worktreeFetchBranch(repo, worktreeAgentId)
      const target = (await gitStatus(repo)).branch
      const source = `alethe/agent-${worktreeAgentId}`
      await get().start(project, repo, source, target, worktreeAgentId)
      const { phase } = get()
      if (phase === 'merged') {
        // Cleanly integrated: kill the agent's process BEFORE trying to
        // remove the worktree — same root cause as the "Reject" bug
        // already fixed (on Windows, deleting a folder that's still a live
        // process's cwd fails). Really waits for the process tree to die.
        const projectAtCleanup = useProjectsStore
          .getState()
          .projects.find((p) => p.id === project.id)
        const terminal = projectAtCleanup?.terminals.find((term) => term.id === paneTerminalId)
        // The GSD Sync child session's "viewer" terminal (if it exists) is
        // a SEPARATE entity, matched only by `cwd` — killing just the main
        // pane here and leaving `deleteTerminal` (further below) to kill
        // the viewer last isn't enough: `worktreeRemove`, right after,
        // already deletes the folder from disk while the viewer's process
        // may still be alive in it (confirmed live: "ENOENT: no such file
        // or directory, lstat <worktree>" in an orphaned GSD Sync
        // terminal). Kill both together now, before any disk removal.
        const gsdViewer = projectAtCleanup?.terminals.find(
          (term) => term.gsdSyncViewer && term.cwd === terminal?.cwd,
        )
        const ptyIds = [...(terminal?.tabs ?? []), ...(gsdViewer?.tabs ?? [])]
          .map((tab) => tab.ptyId)
          .filter((id): id is string => Boolean(id))
        await Promise.all(ptyIds.map((id) => killPtyTree(id).catch(() => [])))

        try {
          await worktreeRemove(repo, worktreeAgentId, true)
        } catch (err) {
          // "worktree_not_found" = it had already been removed, harmless.
          // A real failure can never just vanish into a console.warn — it
          // becomes a tracked orphan (same safety net as abort()/Reject),
          // otherwise the folder stays stuck on disk forever, with no
          // trace in the UI — and the already-shown "Merge complete" toast
          // ends up looking like a lie to the user (real bug, confirmed
          // live: the worktree survived and nothing warned about it). Now it warns too.
          if (!String(err).includes('worktree_not_found')) {
            useProjectsStore.getState().addOrphanWorktree(project.id, {
              path: terminal?.cwd ?? '',
              mode: 'gitWorktree',
            })
            toast(t('merge.worktreeRemoveFailedTitle'), String(err).slice(0, 300))
          }
          console.warn('[mergeStore] worktree already removed?', err)
        }

        // Agent post-merge action (project config) — real bug fixed:
        // `relocateMergeAgentTerminal` already existed, ready and tested,
        // but was never called; the terminal was always closed
        // unconditionally here, ignoring the user-configured "Create a new
        // branch and keep chat active"/"...keep session" settings.
        const postAction = project.mergePostAction ?? 'closeTerminal'
        if (postAction === 'closeTerminal') {
          useProjectsStore.getState().deleteTerminal(project.id, paneTerminalId)
        } else {
          const relocated = await useProjectsStore
            .getState()
            .relocateMergeAgentTerminal(project.id, paneTerminalId, {
              keepSession: postAction === 'relocateKeepSession',
            })
          if (!relocated.ok) {
            // Doesn't leave the terminal stuck pointing at a folder that
            // was just removed — falls back to closing it as a last resort.
            toast(t('merge.relocateFailedTitle'), relocated.error ?? '')
            useProjectsStore.getState().deleteTerminal(project.id, paneTerminalId)
          }
        }
      }
      // On conflict, the normal flow continues (ephemeral agent +
      // Finalize); the original worktree/pane stay intact until the merge completes.
    } catch (err) {
      set({ phase: 'failed', error: String(err) })
      toast(t('merge.blockedTitle', { stage: 'integrate' }), String(err).slice(0, 300))
    }
  },

  abort: async () => {
    const { repo, env, projectId, agentTerminalId, phase, isFinalizing } = get()
    if (isFinalizing) {
      // Validate/Integrate (manual click) is already in progress — if the
      // click on "Abort" landed right in the middle of that call, the
      // reentrancy guard used to ignore the click with no warning at all,
      // making it look like the button simply did nothing (confirmed
      // live: it only worked on the second click, with no explanation).
      toast(t('merge.abortBusyTitle'), t('merge.abortBusy'))
      return
    }

    if (phase === 'terminal_error') {
      set({ isFinalizing: true })
      stopResolvingWatch()
      if (repo && env && projectId) {
        try {
          const result = await mergeForceCleanup(repo, env.id)
          if (result.deleted && !result.pruned) {
            useProjectsStore.getState().addOrphanWorktree(projectId, {
              path: env.path,
              mode: 'gitWorktree',
              pruneOnly: true,
              cleanAttempts: 0,
            })
          } else if (!result.deleted) {
            useProjectsStore.getState().addOrphanWorktree(projectId, {
              path: env.path,
              mode: 'gitWorktree',
              requiresRawDeletion: true,
            })
          }
          // deleted && pruned: fully cleaned up, nothing to track.
        } catch (err) {
          console.error('[mergeStore] raw cleanup failed:', err)
          useProjectsStore.getState().addOrphanWorktree(projectId, {
            path: env.path,
            mode: 'gitWorktree',
            requiresRawDeletion: true,
          })
        }
      }
      if (projectId && agentTerminalId) {
        useProjectsStore.getState().deleteTerminal(projectId, agentTerminalId)
      }
      set({
        phase: 'idle',
        env: null,
        outcome: null,
        agentTerminalId: null,
        worktreeAgentId: null,
        error: null,
        isFinalizing: false,
        retryCount: 0,
        adminLockReason: null,
      })
      return
    }

    stopResolvingWatch()
    if (repo && env) {
      try {
        await mergeAbort(repo, env.id)
      } catch (err) {
        console.error('[mergeStore] Failed to abort merge:', err)
      }
    }
    if (projectId && agentTerminalId) {
      useProjectsStore.getState().deleteTerminal(projectId, agentTerminalId)
    }
    set({
      phase: 'idle',
      env: null,
      outcome: null,
      agentTerminalId: null,
      worktreeAgentId: null,
      error: null,
      retryCount: 0,
      adminLockReason: null,
    })
  },

  reset: () => {
    stopResolvingWatch()
    set({
      phase: 'idle',
      analysis: null,
      env: null,
      outcome: null,
      error: null,
      agentTerminalId: null,
      worktreeAgentId: null,
      isFinalizing: false,
      retryCount: 0,
      adminLockReason: null,
    })
  },
}))
