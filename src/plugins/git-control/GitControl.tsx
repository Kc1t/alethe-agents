import { Check, GitBranch, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useGitStatusPolling } from '../../hooks/useGitStatusPolling'
import { readableError } from '../../lib/errors'
import { useT } from '../../lib/i18n'
import { confirmAction } from '../../lib/platform/dialog'
import {
  getPtyCwd,
  gitCommit,
  gitDiscard,
  gitInit,
  gitPull,
  gitPush,
  type GitRepositoryStatus,
  gitStage,
  gitStatus,
  gitSwitchBranch,
  gitUnstage,
  openInFileExplorer,
} from '../../lib/tauri'
import { useUiStore } from '../../stores/uiStore'
import { type GitChangeActions, GitChangeGroups } from './GitChangeGroups'
import { changeGroups, uniqueCount } from './gitChanges'
import { GitCommitPanel } from './GitCommitPanel'
import { ERROR_KEYS, errorCode } from './gitControl.helpers'
import styles from './GitControl.module.css'
import { GitGraph } from './GitGraph'
import { GitRepoBar } from './GitRepoBar'
import { IncomingOutgoing } from './IncomingOutgoing'
import { useGitRepositories } from './useGitRepositories'

const QUIET_REFRESH_GAP_MS = 1500

type GitControlProps = {
  projectId: string
  cwd: string
  ptyId: string | null
  terminalName: string
}

export function GitControl({ projectId, cwd, ptyId }: GitControlProps) {
  const t = useT()
  const pushToast = useUiStore((state) => state.pushToast)
  const [liveCwd, setLiveCwd] = useState(cwd)
  const [status, setStatus] = useState<GitRepositoryStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const requestId = useRef(0)
  const lastAutoRefreshRef = useRef(0)
  const lastSnapshot = useRef('')
  const repos = useGitRepositories(liveCwd || null)
  const target = repos.selected ?? liveCwd

  useEffect(() => {
    setLiveCwd(cwd)
    if (cwd || !ptyId) return
    let cancelled = false
    getPtyCwd(ptyId)
      .then((value) => {
        if (!cancelled && value) setLiveCwd(value)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [cwd, ptyId])

  const refresh = useCallback(
    async (quiet = false) => {
      if (quiet) {
        const now = Date.now()
        if (now - lastAutoRefreshRef.current < QUIET_REFRESH_GAP_MS) return
        lastAutoRefreshRef.current = now
      }
      if (!target) {
        setStatus(null)
        setError('directory_not_found')
        setLoading(false)
        return
      }
      const id = ++requestId.current
      if (!quiet) setLoading(true)
      try {
        const next = await gitStatus(target)
        if (requestId.current !== id) return
        const snapshot = JSON.stringify(next)
        if (snapshot !== lastSnapshot.current) {
          lastSnapshot.current = snapshot
          setStatus(next)
        }
        setError(null)
      } catch (cause) {
        if (requestId.current !== id) return
        lastSnapshot.current = ''
        setStatus(null)
        setError(errorCode(cause))
      } finally {
        if (requestId.current === id) setLoading(false)
      }
    },
    [target],
  )

  useEffect(() => {
    lastSnapshot.current = ''
    void refresh()
    return () => {
      requestId.current += 1
    }
  }, [refresh])
  useGitStatusPolling(refresh, lastAutoRefreshRef)

  const groups = useMemo(
    () => (status ? changeGroups(status) : { conflicts: [], staged: [], changes: [] }),
    [status],
  )

  const run = async (action: () => Promise<unknown>, success?: string): Promise<boolean> => {
    if (busy) return false
    setBusy(true)
    try {
      await action()
      if (success) pushToast({ title: success, body: '' })
      return true
    } catch (cause) {
      pushToast({ title: t('git.error.action'), body: readableError(cause) })
      return false
    } finally {
      lastAutoRefreshRef.current = 0
      await refresh(true)
      setBusy(false)
    }
  }

  if (!liveCwd) {
    return <GitMessage title={t('git.empty.noFolder')} description={t('git.empty.noFolderDesc')} />
  }

  if (repos.repositories === null || (loading && !status)) {
    return <GitMessage title={t('git.loading')} />
  }

  if (error && !status) {
    const isNotRepo = error === 'not_a_git_repository'
    return (
      <GitMessage
        title={t(ERROR_KEYS[error] ?? 'git.error.generic')}
        description={
          isNotRepo
            ? t('git.initOffer.body')
            : error.startsWith('git_command_failed:')
              ? error.slice(error.indexOf(':') + 1)
              : undefined
        }
        action={
          <div className={styles.messageActions}>
            {isNotRepo ? (
              <button
                type="button"
                className={`${styles.retry} ${styles.retryPrimary}`}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await gitInit(liveCwd)
                    repos.rediscover()
                  }, t('git.initOffer.successTitle'))
                }
              >
                <GitBranch size={13} />
                {busy ? t('git.initOffer.busy') : t('git.initOffer.button')}
              </button>
            ) : null}
            <button type="button" className={styles.retry} onClick={() => void refresh()}>
              <RefreshCw size={13} />
              {t('git.refresh')}
            </button>
          </div>
        }
      />
    )
  }

  if (!status) return null
  const root = status.repoRoot
  const total = uniqueCount(status)

  const actions: GitChangeActions = {
    stage: (paths) => void run(() => gitStage(root, paths)),
    unstage: (paths) => void run(() => gitUnstage(root, paths)),
    discard: async (items) => {
      if (!(await confirmAction(t('git.confirm.discard', { count: items.length })))) return
      const tracked = items.filter((item) => !item.untracked).map((item) => item.path)
      const untracked = items.filter((item) => item.untracked).map((item) => item.path)
      void run(async () => {
        if (tracked.length > 0) await gitDiscard(root, tracked, false)
        if (untracked.length > 0) await gitDiscard(root, untracked, true)
      })
    },
  }
  const commit = (message: string) => {
    if (status.conflicts.length > 0) {
      pushToast({ title: t('git.error.conflicts'), body: '' })
      return Promise.resolve(false)
    }
    return run(async () => {
      if (status.staged.length === 0)
        await gitStage(root, [...groups.changes.map((item) => item.path)])
      await gitCommit(root, message)
    }, t('git.commit.done'))
  }
  const sync = () =>
    void run(async () => {
      if (status.behind > 0) await gitPull(root)
      await gitPush(root)
    }, t('git.sync.done'))

  return (
    <div className={styles.panel} aria-busy={busy}>
      <GitRepoBar
        repositories={
          repos.repositories.length > 0
            ? repos.repositories
            : [{ root, name: root.split(/[\\/]/).pop() ?? root, relative: '' }]
        }
        selected={repos.selected ?? root}
        counts={repos.counts}
        onSelectRepository={repos.select}
        branch={status.branch}
        detached={status.detached}
        ahead={status.ahead}
        behind={status.behind}
        busy={busy}
        loading={loading}
        onSwitchBranch={(branch) =>
          void run(() => gitSwitchBranch(root, branch), t('git.bar.switched', { branch }))
        }
        onSync={sync}
        onRefresh={() => {
          repos.rediscover()
          void refresh()
        }}
        onReveal={() => void openInFileExplorer(root)}
      />
      <GitCommitPanel
        key={root}
        repoRoot={root}
        branch={status.detached ? t('git.detached') : status.branch}
        stagedCount={status.staged.length}
        totalCount={total}
        ahead={status.ahead}
        behind={status.behind}
        busy={busy}
        onCommit={commit}
        onSync={sync}
      />
      <div className={styles.scroll}>
        {total > 0 ? (
          <GitChangeGroups
            groups={groups}
            projectId={projectId}
            repoRoot={root}
            disabled={busy}
            actions={actions}
          />
        ) : (
          <div className={styles.clean}>
            <Check size={18} />
            <strong>{t('git.clean')}</strong>
            <span>{t('git.cleanDesc')}</span>
          </div>
        )}
        <IncomingOutgoing repoRoot={root} ahead={status.ahead} behind={status.behind} />
        <GitGraph repoRoot={root} onMutated={() => void refresh(true)} />
      </div>
    </div>
  )
}

function GitMessage({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: React.ReactNode
}) {
  return (
    <div className={styles.message}>
      <GitBranch size={22} />
      <strong>{title}</strong>
      {description ? <span>{description}</span> : null}
      {action}
    </div>
  )
}
