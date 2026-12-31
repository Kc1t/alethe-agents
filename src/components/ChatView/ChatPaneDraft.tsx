import { FolderOpen, History, MessageSquareDashed } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'

import { useT } from '../../lib/i18n'
import type { ClaudeSessionMeta } from '../../lib/tauri'
import type { ChatAgent } from '../../lib/types'
import { cx } from '../ui/cx'
import type { ChatFolderOption } from './ChatComposer'
import { agentName } from './chatOptions'
import { sessionLabel, sessionWhen } from './chatPane.helpers'
import styles from './ChatPaneDraft.module.css'
import chatViewStyles from './ChatView.module.css'
import type { ChatPaneActions, ChatPaneState } from './useChatPaneStore'

export type ChatPaneDraftProps = {
  agent: ChatAgent
  errorBanner: ReactNode
  mcpCard: ReactNode
  composer: ReactNode
  folderOptions: ChatFolderOption[]
  draftFolder: ChatFolderOption | undefined
  recent: ClaudeSessionMeta[]
  state: ChatPaneState
  actions: ChatPaneActions
}

const MAX_FOLDERS = 4

/** Where the chat will work. The full path is in the tooltip, and in the composer once picked. */
function FolderChips({
  options,
  picked,
}: {
  options: ChatFolderOption[]
  picked: string | undefined
}): ReactElement {
  return (
    <div className={styles.starts}>
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          title={option.hint}
          aria-pressed={option.key === picked}
          className={cx(styles.start, option.key === picked && styles.startOn)}
          onClick={option.select}
        >
          {option.key === 'scratch' ? <MessageSquareDashed size={14} /> : <FolderOpen size={14} />}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  )
}

/** A new chat with no conversation yet: the composer, folder picks and recent sessions. */
export function ChatPaneDraft({
  agent,
  errorBanner,
  mcpCard,
  composer,
  folderOptions,
  draftFolder,
  recent,
  state,
  actions,
}: ChatPaneDraftProps) {
  const t = useT()
  return (
    <section className={chatViewStyles.empty}>
      <div className={styles.emptyBox}>
        <h2>{t('chatMode.empty.title')}</h2>
        <p className={styles.emptySub}>
          {t('chatMode.empty.subtitle', { agent: agentName(t, agent) })}
        </p>
        {errorBanner}
        {mcpCard}
        {composer}
        {folderOptions.length > 1 ? (
          <FolderChips options={folderOptions.slice(-MAX_FOLDERS)} picked={draftFolder?.key} />
        ) : null}
        {recent.length > 0 && state.draftTarget && !('scratch' in state.draftTarget) ? (
          <div className={styles.recent}>
            <div className={styles.recentHead}>{t('chatMode.recent.heading')}</div>
            {recent.map((session) => (
              <button
                key={session.id}
                type="button"
                className={styles.recentRow}
                onClick={() => {
                  const target = state.draftTarget
                  if (!target || 'scratch' in target) return
                  void actions.continueSession({
                    agent: 'claude',
                    cwd: target.cwd,
                    projectId: target.projectId,
                    sessionId: session.id,
                    title: sessionLabel(session) ?? undefined,
                  })
                }}
              >
                <History size={13} />
                <span className={styles.recentTitle}>{sessionLabel(session)}</span>
                <span className={styles.recentWhen}>{sessionWhen(session.modified_at_ms)}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  )
}
