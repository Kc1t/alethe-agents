import { ArrowDown, ArrowUp, Check, FolderSearch, GitBranch, RefreshCw } from 'lucide-react'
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
  gitUnstage,
  openInFileExplorer,
} from '../../lib/tauri'
import { useUiStore } from '../../stores/uiStore'
import { ChangeGroup } from './ChangeTree'
import { ERROR_KEYS, errorCode, uniquePaths } from './gitControl.helpers'
import styles from './GitControl.module.css'
import { GitGraph } from './GitGraph'
import { IncomingOutgoing } from './IncomingOutgoing'

type GitControlProps = {
  projectId: string
  cwd: string
  ptyId: string | null
  terminalName: string
}
export function GitControl({ projectId, cwd, ptyId, terminalName }: GitControlProps) {
  const t = useT()
  const pushToast = useUiStore((state) => state.pushToast)
  const [liveCwd, setLiveCwd] = useState(cwd)
  const [status, setStatus] = useState<GitRepositoryStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const requestId = useRef(0)

  // Throttles focus-event bursts; a manual refresh (quiet=false) bypasses it.
  const lastAutoRefreshRef = useRef(0)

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
        if (now - lastAutoRefreshRef.current < 1500) return
        lastAutoRefreshRef.current = now
      }
      if (!liveCwd) {
        setStatus(null)
        setError('directory_not_found')
        setLoading(false)
        return
      }
      const id = ++requestId.current
      if (!quiet) setLoading(true)
      try {
        const next = await gitStatus(liveCwd)
        if (requestId.current !== id) return
        setStatus(next)
        setError(null)
      } catch (cause) {
        if (requestId.current !== id) return
        setStatus(null)
        setError(errorCode(cause))
      } finally {
        if (requestId.current === id) setLoading(false)
      }
    },
    [liveCwd],
  )

  useEffect(() => {
    void refresh()
    return () => {
      requestId.current += 1
    }
  }, [refresh])
  useGitStatusPolling(refresh, lastAutoRefreshRef)

  const run = async (action: () => Promise<unknown>, success?: string) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
      if (success) pushToast({ title: success, body: '' })
      await refresh(true)
    } catch (cause) {
      pushToast({ title: t('git.error.action'), body: readableError(cause) })
    } finally {
      setBusy(false)
    }
  }

  const allStageable = useMemo(
    () =>
      status ? uniquePaths([...status.changes, ...status.untracked, ...status.conflicts]) : [],
    [status],
  )

  const commit = async () => {
    if (!status || !message.trim() || busy) return
    if (status.conflicts.length > 0) {
      pushToast({ title: t('git.error.conflicts'), body: '' })
      return
    }
    if (status.staged.length === 0) {
      if (allStageable.length === 0) return
      if (!(await confirmAction(t('git.confirm.stageAllCommit')))) return
    }
    await run(async () => {
      if (status.staged.length === 0) await gitStage(status.repoRoot, allStageable)
      await gitCommit(status.repoRoot, message.trim())
      setMessage('')
    }, t('git.commit.done'))
  }

  const sync = async () => {
    if (!status || busy) return
    await run(async () => {
      if (status.behind > 0) await gitPull(status.repoRoot)
      await gitPush(status.repoRoot)
    }, t('git.sync.done'))
  }

  const handleInitGit = async () => {
    if (!liveCwd || busy) return
    setBusy(true)
    try {
      await gitInit(liveCwd)
      pushToast({ title: t('git.initOffer.successTitle'), body: t('git.initOffer.successBody') })
      await refresh()
    } catch (cause) {
      pushToast({ title: t('git.error.action'), body: readableError(cause) })
    } finally {
      setBusy(false)
    }
  }

  if (!liveCwd) {
    return <GitMessage title={t('git.empty.noFolder')} description={t('git.empty.noFolderDesc')} />
  }

  if (loading && !status) {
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
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
            {isNotRepo ? (
              <button
                type="button"
                className={`${styles.retry} ${styles.retryPrimary}`}
                style={{ width: '100%' }}
                disabled={busy}
                onClick={() => void handleInitGit()}
              >
                <GitBranch size={13} />
                {busy ? t('git.initOffer.busy') : t('git.initOffer.button')}
              </button>
            ) : null}
            <button
              type="button"
              className={styles.retry}
              style={{ width: '100%' }}
              onClick={() => void refresh()}
            >
              <RefreshCw size={13} />
              {t('git.refresh')}
            </button>
          </div>
        }
      />
    )
  }

  if (!status) return null
  const total =
    status.staged.length + status.changes.length + status.untracked.length + status.conflicts.length
  const syncTitle = t('git.sync.title', { ahead: status.ahead, behind: status.behind })

  return (
    <div className={styles.panel} aria-busy={busy}>
      <div className={styles.repoHeader} title={status.repoRoot}>
        <div className={styles.repoContext}>
          <strong>{terminalName}</strong>
          <span>{status.repoRoot}</span>
        </div>
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => void openInFileExplorer(status.repoRoot)}
          title={t('files.revealFolder')}
          aria-label={t('files.revealFolder')}
        >
          <FolderSearch size={13} />
        </button>
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => void refresh()}
          disabled={loading || busy}
          title={t('git.refresh')}
          aria-label={t('git.refresh')}
        >
          <RefreshCw size={13} className={loading ? styles.spinning : undefined} />
        </button>
      </div>

      <div className={styles.branchRow}>
        <GitBranch size={13} />
        <span>{status.branch}</span>
        {status.detached ? <small>{t('git.detached')}</small> : null}
        <button
          type="button"
          className={styles.syncButton}
          onClick={() => void sync()}
          disabled={busy || status.detached}
          title={syncTitle}
          aria-label={syncTitle}
        >
          <RefreshCw size={12} className={busy ? styles.spinning : undefined} />
          <span className={styles.syncCounts}>
            <span>
              <ArrowDown size={11} />
              {status.behind}
            </span>
            <span>
              <ArrowUp size={11} />
              {status.ahead}
            </span>
          </span>
        </button>
      </div>

      <div className={styles.commitBox}>
        <textarea
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') void commit()
          }}
          placeholder={t('git.commit.placeholder')}
          aria-label={t('git.commit.placeholder')}
          rows={2}
        />
        <div className={styles.commitRow}>
          <button
            type="button"
            className={styles.commitButton}
            disabled={!message.trim() || busy || total === 0}
            onClick={() => void commit()}
          >
            <Check size={14} />
            {busy ? t('git.commit.busy') : t('git.commit.action')}
          </button>
          <button
            type="button"
            className={styles.syncWide}
            disabled={busy || status.detached}
            onClick={() => void sync()}
            title={syncTitle}
          >
            <RefreshCw size={13} className={busy ? styles.spinning : undefined} />
            {t('git.sync.action')}
          </button>
        </div>
      </div>

      <div className={styles.groups}>
        <ChangeGroup
          projectId={projectId}
          repoRoot={status.repoRoot}
          kind="staged"
          label={t('git.group.staged')}
          items={status.staged}
          disabled={busy}
          onPrimary={(paths) => run(() => gitUnstage(status.repoRoot, paths))}
        />
        <ChangeGroup
          projectId={projectId}
          repoRoot={status.repoRoot}
          kind="conflicts"
          label={t('git.group.conflicts')}
          items={status.conflicts}
          disabled={busy}
          onPrimary={(paths) => run(() => gitStage(status.repoRoot, paths))}
        />
        <ChangeGroup
          projectId={projectId}
          repoRoot={status.repoRoot}
          kind="changes"
          label={t('git.group.changes')}
          items={status.changes}
          disabled={busy}
          onPrimary={(paths) => run(() => gitStage(status.repoRoot, paths))}
          onDiscard={(paths) => run(() => gitDiscard(status.repoRoot, paths, false))}
        />
        <ChangeGroup
          projectId={projectId}
          repoRoot={status.repoRoot}
          kind="untracked"
          label={t('git.group.untracked')}
          items={status.untracked}
          disabled={busy}
          onPrimary={(paths) => run(() => gitStage(status.repoRoot, paths))}
          onDiscard={(paths) => run(() => gitDiscard(status.repoRoot, paths, true))}
        />
        {total === 0 ? (
          <div className={styles.clean}>
            <Check size={18} />
            <strong>{t('git.clean')}</strong>
            <span>{t('git.cleanDesc')}</span>
          </div>
        ) : null}
      </div>

      <IncomingOutgoing repoRoot={status.repoRoot} ahead={status.ahead} behind={status.behind} />
      <GitGraph repoRoot={status.repoRoot} onMutated={() => void refresh(true)} />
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
