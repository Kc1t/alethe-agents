import { Check, PenLine, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import { DotmCircular2 } from '../../components/ui/DotmCircular2'
import { readableError } from '../../lib/errors'
import { type MessageKey, useT } from '../../lib/i18n'
import { gitSuggestCommitMessage } from '../../lib/tauri'
import { useUiStore } from '../../stores/uiStore'
import {
  suggestEngine,
  suggestEngineLabel,
  useCommitSuggestSettings,
} from './commitSuggestSettings'
import styles from './GitCommitPanel.module.css'
import { SuggestEngineMenu } from './SuggestEngineMenu'

const SUGGEST_ERRORS: Record<string, MessageKey> = {
  claude_not_found: 'git.suggest.noClaude',
  codex_not_found: 'git.suggest.noCodex',
  nothing_to_commit: 'git.suggest.nothing',
  commit_suggest_timeout: 'git.suggest.timeout',
  invalid_model: 'git.suggest.invalidModel',
}

export type GitCommitPanelProps = {
  repoRoot: string
  branch: string
  stagedCount: number
  totalCount: number
  ahead: number
  behind: number
  busy: boolean
  onCommit: (message: string) => Promise<boolean>
  onSync: () => void
}

export function GitCommitPanel({
  repoRoot,
  branch,
  stagedCount,
  totalCount,
  ahead,
  behind,
  busy,
  onCommit,
  onSync,
}: GitCommitPanelProps) {
  const t = useT()
  const pushToast = useUiStore((state) => state.pushToast)
  const agent = useCommitSuggestSettings((state) => state.agent)
  const codexModel = useCommitSuggestSettings((state) => state.codexModel)
  const [message, setMessage] = useState('')
  const [suggesting, setSuggesting] = useState(false)
  const canCommit = Boolean(message.trim()) && totalCount > 0 && !busy
  const showSync = totalCount === 0 && (ahead > 0 || behind > 0)

  const suggest = async () => {
    if (suggesting || totalCount === 0) return
    setSuggesting(true)
    try {
      setMessage((await gitSuggestCommitMessage(repoRoot, await suggestEngine(agent))).trim())
    } catch (cause) {
      const code = readableError(cause)
      const key = Object.entries(SUGGEST_ERRORS).find(([prefix]) => code.includes(prefix))?.[1]
      pushToast({ title: t('git.suggest.failed'), body: key ? t(key) : code })
    } finally {
      setSuggesting(false)
    }
  }

  const commit = async () => {
    if (!canCommit) return
    if (await onCommit(message.trim())) setMessage('')
  }

  return (
    <div className={styles.panel}>
      <div className={styles.box}>
        <textarea
          className={styles.message}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') void commit()
          }}
          placeholder={t('git.commit.placeholderOn', { branch })}
          aria-label={t('git.commit.placeholderOn', { branch })}
          rows={message.includes('\n') ? 4 : 2}
          disabled={suggesting}
        />
        <div className={styles.boxBar}>
          <SuggestEngineMenu />
          <button
            type="button"
            className={styles.suggest}
            onClick={() => void suggest()}
            disabled={suggesting || totalCount === 0}
            title={t('git.suggest.with', { engine: suggestEngineLabel(t, agent, codexModel) })}
          >
            {suggesting ? (
              <DotmCircular2 size={12} dotSize={2} cellPadding={1} speed={1.2} bloom />
            ) : (
              <PenLine size={12} />
            )}
            {t('git.suggest.button')}
          </button>
        </div>
      </div>
      {showSync ? (
        <button type="button" className={styles.commit} disabled={busy} onClick={onSync}>
          <RefreshCw size={13} />
          {t('git.sync.changes', { behind, ahead })}
        </button>
      ) : (
        <button
          type="button"
          className={styles.commit}
          disabled={!canCommit}
          onClick={() => void commit()}
          title={t('git.commit.shortcut')}
        >
          <Check size={14} />
          {busy
            ? t('git.commit.busy')
            : stagedCount > 0
              ? t('git.commit.action')
              : t('git.commit.all')}
        </button>
      )}
    </div>
  )
}
