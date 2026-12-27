import { Check, Copy, Pencil } from 'lucide-react'
import { memo, useState } from 'react'

import {
  type ChatShellMessage as ShellMessage,
  settledStatus,
  SHELL_ERROR_CODES,
  shellCommandOf,
} from '../../lib/chat/chatShell'
import { type MessageKey, useT } from '../../lib/i18n'
import { ShellIcon } from '../icons/AgentIcons'
import styles from './ChatShellMessage.module.css'
import { ChatSpinner } from './ChatSpinner'
import { formatSeconds } from './chatThreadTools'
import { formatStamp } from './format'

const COPIED_MS = 1200

function CopyAction({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), COPIED_MS)
        })
      }}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
    </button>
  )
}

/** A `!command` the user ran from the composer: the command, how it ended and what it printed. */
export const ChatShellMessage = memo(function ChatShellMessage({
  message,
  running,
  onEdit,
}: {
  message: ShellMessage
  running: boolean
  onEdit: (text: string) => void
}) {
  const t = useT()
  const { shell } = message
  const status = settledStatus(shell, running)
  const command = shellCommandOf(message.text)
  const error = shell.error
    ? SHELL_ERROR_CODES.includes(shell.error)
      ? t(`chatMode.shell.error.${shell.error}` as MessageKey)
      : t('chatMode.shell.failedToStart', { error: shell.error })
    : null
  const outcome =
    status === 'running'
      ? t('chatMode.shell.running')
      : status === 'timedOut'
        ? t('chatMode.shell.timedOut')
        : status === 'cancelled'
          ? t('chatMode.shell.stopped')
          : error
            ? t('chatMode.shell.notRun')
            : t('chatMode.shell.exit', { code: shell.exitCode ?? '?' })
  const tone = status === 'done' ? styles.ok : status === 'running' ? styles.busy : styles.bad
  return (
    <div className={styles.shell} aria-label={t('chatMode.shell.label')}>
      <div className={styles.card}>
        <div className={styles.head}>
          <ShellIcon size={13} />
          <code className={styles.command}>{command}</code>
          <span className={`${styles.outcome} ${tone}`}>
            {status === 'running' ? <ChatSpinner size={11} /> : null}
            {outcome}
            {shell.durationMs !== undefined && status !== 'running'
              ? ` · ${formatSeconds(shell.durationMs)}`
              : null}
          </span>
        </div>
        {error ? <div className={styles.error}>{error}</div> : null}
        {shell.truncated ? (
          <div className={styles.note}>{t('chatMode.shell.truncated')}</div>
        ) : null}
        {shell.output ? (
          <pre className={styles.output}>{shell.output}</pre>
        ) : status !== 'running' && !error ? (
          <div className={styles.empty}>{t('chatMode.shell.noOutput')}</div>
        ) : null}
      </div>
      <span className={styles.foot}>
        <span className={styles.actions}>
          <CopyAction text={command} label={t('chatMode.shell.copyCommand')} />
          {shell.output ? (
            <CopyAction text={shell.output} label={t('chatMode.shell.copyOutput')} />
          ) : null}
          <button
            type="button"
            title={t('chatMode.shell.edit')}
            aria-label={t('chatMode.shell.edit')}
            onClick={() => onEdit(message.text)}
          >
            <Pencil size={12} />
          </button>
        </span>
        <span className={styles.when} title={new Date(message.at).toLocaleString()}>
          {formatStamp(message.at)}
        </span>
      </span>
    </div>
  )
})
