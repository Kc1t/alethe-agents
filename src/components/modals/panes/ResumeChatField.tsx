import { History } from 'lucide-react'
import { useState } from 'react'

import { useT } from '../../../lib/i18n'
import { useProjectsStore } from '../../../stores/projectsStore'
import {
  type ChatEntry,
  formatRelative,
  matchesSessionFilter,
  type ResumableAgent,
  sessionTitle,
  useAgentSessions,
} from '../sessions/useAgentSessions'
import { findOpenChat } from './newTerminalResume'
import styles from './ResumeChatField.module.css'

export type ResumeChoice = {
  agent: ResumableAgent
  cwd: string
  id: string
  title: string
}

type Props = {
  agent: ResumableAgent
  cwd: string
  value: ResumeChoice | null
  onChange: (choice: ResumeChoice | null) => void
}

export function ResumeChatField({ agent, cwd, value, onChange }: Props) {
  const t = useT()
  const language = useProjectsStore((s) => s.preferences.language)
  const projects = useProjectsStore((s) => s.projects)
  const [isPicking, setIsPicking] = useState(false)
  const [filter, setFilter] = useState('')
  const { entries, error } = useAgentSessions(agent, cwd, isPicking)

  const visible = entries?.filter((entry) => matchesSessionFilter(entry, filter)) ?? null

  const startPicking = () => {
    setFilter('')
    setIsPicking(true)
  }

  const pick = (entry: ChatEntry) => {
    onChange({ agent, cwd, id: entry.id, title: sessionTitle(entry, t) })
    setIsPicking(false)
  }

  const clear = () => {
    onChange(null)
    setIsPicking(false)
  }

  const emptyText =
    entries && entries.length === 0 ? t('mod.noSessionsForCwd') : t('mod.noSessionsMatchFilter')

  return (
    <div className={styles.field}>
      <span className={styles.label}>
        <span className={styles.labelText}>{t('term.resumeChatLabel')}</span>
        {isPicking || value ? (
          <button type="button" className={styles.action} onClick={clear}>
            {t('term.resumeChatStartFresh')}
          </button>
        ) : null}
        {!isPicking ? (
          <button type="button" className={styles.action} onClick={startPicking}>
            {value ? t('term.resumeChatChange') : t('term.resumeChatPick')}
          </button>
        ) : null}
      </span>

      {value && !isPicking ? (
        <div className={styles.selected} title={value.id}>
          <History size={14} aria-hidden="true" />
          <span className={styles.selectedTitle}>{value.title}</span>
        </div>
      ) : null}

      {isPicking ? (
        <>
          <input
            type="text"
            className={styles.search}
            placeholder={t('term.resumeChatSearch')}
            aria-label={t('term.resumeChatSearch')}
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            autoFocus
          />
          {error ? <div className={styles.error}>{error}</div> : null}
          <div className={styles.list} role="listbox" aria-label={t('term.resumeChatLabel')}>
            {visible === null ? (
              <div className={styles.empty}>{t('mod.loadingSessions')}</div>
            ) : visible.length === 0 ? (
              <div className={styles.empty}>{emptyText}</div>
            ) : (
              visible.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="option"
                  aria-selected={value?.id === entry.id}
                  className={styles.item}
                  onClick={() => pick(entry)}
                  title={entry.id}
                >
                  <span className={styles.itemTitle}>{sessionTitle(entry, t)}</span>
                  <span className={styles.itemMeta}>
                    {findOpenChat(projects, agent, entry.id) ? (
                      <span className={styles.openBadge}>{t('term.resumeChatOpen')}</span>
                    ) : null}
                    {formatRelative(entry.modifiedAtMs, t, language)}
                    {entry.messageCount !== null
                      ? ` · ${t('mod.msgsCount', { count: entry.messageCount })}`
                      : ''}
                  </span>
                </button>
              ))
            )}
          </div>
        </>
      ) : null}
    </div>
  )
}
