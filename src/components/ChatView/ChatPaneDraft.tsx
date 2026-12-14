import { FolderOpen, History, MessageSquareDashed } from 'lucide-react'
import type { ReactNode } from 'react'

import { useT } from '../../lib/i18n'
import type { ClaudeSessionMeta } from '../../lib/tauri'
import type { ChatAgent } from '../../lib/types'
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
        <div className={styles.starts}>
          {folderOptions.slice(-4).map((option) => (
            <button
              key={option.key}
              type="button"
              className={`${styles.start} ${option.key === draftFolder?.key ? styles.startOn : ''}`}
              onClick={option.select}
            >
              {option.key === 'scratch' ? (
                <MessageSquareDashed size={14} />
              ) : (
                <FolderOpen size={14} />
              )}
              <span>
                {option.label}
                <span className={styles.startHint}>{option.hint}</span>
              </span>
            </button>
          ))}
        </div>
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
