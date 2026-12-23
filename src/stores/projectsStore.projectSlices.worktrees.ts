/** Worktree actions of the projects slice: relocation, migration and orphan cleanup. */
import { nanoid } from 'nanoid'

import { getLocale, translate } from '../lib/i18n'
import { getProjectRepoRoot } from '../lib/terminals/terminalFactory'
import type { ProjectsState } from './projectsStore'
import type { SliceCtx } from './projectsStore.slices'
import { useUiStore } from './uiStore'

function t(key: Parameters<typeof translate>[1], params?: Record<string, string | number>) {
  return translate(getLocale(), key, params)
}

const migratingWorktreeProjectIds = new Set<string>()

type ProjectWorktreesSlice = Pick<
  ProjectsState,
  | 'relocateMergeAgentTerminal'
  | 'migrateProjectTerminalsToWorktrees'
  | 'addOrphanWorktree'
  | 'removeOrphanWorktree'
  | 'setCleaningOrphans'
  | 'cleanupOrphanWorktrees'
>

export function createProjectWorktreesSlice({
  set,
  get,
  update,
  updateProject,
}: SliceCtx): ProjectWorktreesSlice {
  return {
    relocateMergeAgentTerminal: async (projectId, terminalId, _opts) => {
      // `keepSession` is disabled in the UI (resuming a session from a different
      // directory hangs indefinitely on every agent CLI tested so far) — every
      // relocation currently starts a fresh conversation, same as
      // migrateProjectTerminalsToWorktrees.
      const project = get().projects.find((p) => p.id === projectId)
      const terminal = project?.terminals.find((t) => t.id === terminalId)
      if (!project || !terminal) return { ok: false, error: 'terminal_not_found' }

      const repo = getProjectRepoRoot(project)
      if (!repo) return { ok: false, error: 'no_repo' }

      try {
        const { worktreeProvision } = await import('../lib/tauri')
        const { relaunchAgentPty } = await import('../lib/agents/agentRelaunch')
        const { graphifyRepoOf } = await import('../lib/mcp/claudeMcpConfigs')
        const agentId = `merge-${nanoid(6)}`
        const info = await worktreeProvision(repo, agentId, project.worktreeMode ?? 'gitWorktree')

        for (const tab of terminal.tabs) {
          if (!tab.ptyId) continue
          try {
            await relaunchAgentPty({
              ptyId: tab.ptyId,
              agent: tab.type,
              runtimeProfile: tab.runtimeProfile,
              extraArgs: tab.extraArgs,
              cwd: info.path,
              graphifyRepo: graphifyRepoOf(project, info.path),
              runAsAdmin: tab.runAsAdmin,
            })
            window.dispatchEvent(
              new CustomEvent('alethe:terminal-resize-request', { detail: { ptyId: tab.ptyId } }),
            )
          } catch (restartErr) {
            console.warn(
              `[projectsStore] failed restarting the merge terminal on the new worktree:`,
              restartErr,
            )
          }
        }

        updateProject(projectId, (p) => ({
          ...p,
          terminals: p.terminals.map((t) => {
            if (t.id !== terminalId) return t
            return {
              ...t,
              cwd: info.path,
              worktreeAgentId: agentId,
              tabs: t.tabs.map((tab) => ({
                ...tab,
                cwd: info.path,
                sessionId: undefined,
                previousSessionIds: undefined,
              })),
            }
          }),
        }))

        return { ok: true }
      } catch (err) {
        return { ok: false, error: String(err) }
      }
    },

    migrateProjectTerminalsToWorktrees: async (projectId, gsdWatcherEnabledOverride) => {
      if (migratingWorktreeProjectIds.has(projectId)) return
      const project = get().projects.find((p) => p.id === projectId)
      if (!project) return
      const repo = getProjectRepoRoot(project)
      if (!repo) {
        useUiStore.getState().pushToast({
          title: t('multiAgent.migrateNoRepoTitle'),
          body: t('multiAgent.migrateNoRepoBody'),
        })
        return
      }

      migratingWorktreeProjectIds.add(projectId)
      try {
        const { worktreeProvision, gitStatus, gsdOpenCodePluginWrite } =
          await import('../lib/tauri')
        const { relaunchAgentPty } = await import('../lib/agents/agentRelaunch')
        const { graphifyRepoOf } = await import('../lib/mcp/claudeMcpConfigs')

        // Keeps the raw not_a_git_repository error out of the final toast.
        let status: Awaited<ReturnType<typeof gitStatus>> | null = null
        try {
          status = await gitStatus(repo)
        } catch {
          useUiStore.getState().pushToast({
            title: t('multiAgent.migrateNoRepoTitle'),
            body: t('multiAgent.migrateNoRepoBody'),
          })
          return
        }
        const dirty = status.staged.length + status.changes.length + status.untracked.length > 0
        if (dirty) {
          useUiStore.getState().pushToast({
            title: t('multiAgent.migrateDirtyTitle'),
            body: t('multiAgent.migrateDirtyBody'),
          })
          return
        }

        const targets = project.terminals.filter(
          (terminal) =>
            !terminal.worktreeAgentId && terminal.kind !== 'web' && terminal.kind !== 'file',
        )
        const succeeded: string[] = []
        const failed: { name: string; error: string }[] = []

        for (const terminal of targets) {
          try {
            const agentId = `${terminal.name.toLowerCase().slice(0, 8)}-${nanoid(6)}`.replace(
              /[^A-Za-z0-9_-]/g,
              'x',
            )
            const info = await worktreeProvision(
              repo,
              agentId,
              project.worktreeMode ?? 'gitWorktree',
            )

            const gsdWatcherEnabled = gsdWatcherEnabledOverride ?? project.gsdWatcherEnabled
            if (
              gsdWatcherEnabled &&
              get().preferences.enabledFeatures.gsdSync &&
              terminal.tabs.some((tab) => tab.type === 'opencode')
            ) {
              const modelChain = get().preferences.gsdSyncModelChain ?? []
              await gsdOpenCodePluginWrite(info.path, modelChain).catch((error) => {
                console.error(
                  `[projectsStore] gsdOpenCodePluginWrite failed for ${info.path}:`,
                  error,
                )
              })
            }

            for (const tab of terminal.tabs) {
              if (!tab.ptyId) continue
              try {
                await relaunchAgentPty({
                  ptyId: tab.ptyId,
                  agent: tab.type,
                  runtimeProfile: tab.runtimeProfile,
                  extraArgs: tab.extraArgs,
                  cwd: info.path,
                  graphifyRepo: graphifyRepoOf(project, info.path),
                  runAsAdmin: tab.runAsAdmin,
                })
                window.dispatchEvent(
                  new CustomEvent('alethe:terminal-resize-request', {
                    detail: { ptyId: tab.ptyId },
                  }),
                )
              } catch (restartErr) {
                console.warn(
                  `[projectsStore] could not restart the tab in the new worktree (${terminal.name}):`,
                  restartErr,
                )
              }
            }

            updateProject(projectId, (p) => ({
              ...p,
              terminals: p.terminals.map((t) => {
                if (t.id !== terminal.id) return t
                return {
                  ...t,
                  cwd: info.path,
                  worktreeAgentId: agentId,
                  tabs: t.tabs.map((tab) => ({
                    ...tab,
                    cwd: info.path,
                    sessionId: undefined,
                    previousSessionIds: undefined,
                  })),
                }
              }),
            }))
            succeeded.push(terminal.name)
          } catch (err) {
            failed.push({ name: terminal.name, error: String(err) })
          }
        }

        if (succeeded.length === 0 && failed.length === 0) {
          useUiStore.getState().pushToast({
            title: t('multiAgent.migrateEmptyTitle'),
            body: t('multiAgent.migrateEmptyBody'),
          })
        } else if (failed.length === 0) {
          useUiStore.getState().pushToast({
            title: t('multiAgent.migrateDoneTitle'),
            body: t('multiAgent.migrateDoneBody', { count: succeeded.length }),
          })
        } else if (succeeded.length === 0) {
          useUiStore.getState().pushToast({
            title: t('multiAgent.migrateFailedTitle'),
            body: t('multiAgent.migrateFailedBody', { error: failed[0].error.slice(0, 200) }),
          })
        } else {
          useUiStore.getState().pushToast({
            title: t('multiAgent.migratePartialTitle'),
            body: t('multiAgent.migratePartialBody', {
              succeeded: succeeded.length,
              failed: failed.length,
              names: failed.map((f) => f.name).join(', '),
            }),
          })
        }
      } finally {
        migratingWorktreeProjectIds.delete(projectId)
      }
    },

    addOrphanWorktree: (projectId, entry) =>
      updateProject(projectId, (p) => {
        const existing = p.orphanWorktrees ?? []
        const index = existing.findIndex((o) => o.path === entry.path)
        if (index === -1) {
          return { ...p, orphanWorktrees: [...existing, entry] }
        }
        const next = [...existing]
        next[index] = {
          ...existing[index],
          ...entry,

          adminLockReason: entry.adminLockReason,
        }
        return { ...p, orphanWorktrees: next }
      }),

    removeOrphanWorktree: (projectId, path) =>
      updateProject(projectId, (p) => ({
        ...p,
        orphanWorktrees: (p.orphanWorktrees ?? []).filter((o) => o.path !== path),
      })),

    setCleaningOrphans: (isCleaningOrphans) => update(() => ({ isCleaningOrphans })),

    cleanupOrphanWorktrees: async (projectId) => {
      const summary = { cleaned: 0, partial: 0, awaitingUnlock: 0, failed: 0 }
      const project = get().projects.find((p) => p.id === projectId)
      const repoPath = project?.terminals[0]?.cwd
      const orphans = project?.orphanWorktrees ?? []
      if (!project || !repoPath || orphans.length === 0) return summary

      const { worktreeCleanup, worktreeRemove } = await import('../lib/tauri')
      set({ isCleaningOrphans: true })

      for (const orphan of orphans) {
        try {
          if (orphan.pruneOnly) {
            // fantasma do git.
            await worktreeCleanup(repoPath)
            get().removeOrphanWorktree(projectId, orphan.path)
            summary.cleaned++
            continue
          }

          // requiresRawDeletion, or no flag yet on the first attempt.
          const agentId = orphan.path.split(/[\\/]/).filter(Boolean).pop() ?? ''
          await worktreeRemove(repoPath, agentId, true)

          try {
            await worktreeCleanup(repoPath)
            get().removeOrphanWorktree(projectId, orphan.path)
            summary.cleaned++
          } catch {
            get().addOrphanWorktree(projectId, {
              path: orphan.path,
              mode: orphan.mode,
              pruneOnly: true,
              requiresRawDeletion: undefined,
              cleanAttempts: 0,
              adminLockReason: undefined,
            })
            summary.partial++
          }
        } catch (error) {
          const message = String(error)
          const adminLockMatch = message.match(/admin_locked:(.*)$/)
          if (adminLockMatch) {
            get().addOrphanWorktree(projectId, {
              ...orphan,
              adminLockReason: adminLockMatch[1],
            })
            summary.awaitingUnlock++
          } else {
            get().addOrphanWorktree(projectId, {
              ...orphan,
              adminLockReason: undefined,
              cleanAttempts: (orphan.cleanAttempts ?? 0) + 1,
            })
            summary.failed++
          }
        }
      }

      set({ isCleaningOrphans: false })
      return summary
    },
  }
}
