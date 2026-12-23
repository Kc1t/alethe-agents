import { ChevronDown } from 'lucide-react'
import { useState } from 'react'

import { useT } from '../../lib/i18n'
import { Collapse } from '../ui/Collapse'
import { ChatSessionIcon } from './ChatSessionIcon'
import { openProjectChat, PROJECT_CHATS_PREVIEW, type ProjectChatEntry } from './projectChatList'
import styles from './ProjectChats.module.css'

/** Collapsible list of a project's chats that no pane row shows yet; a click resumes one. */
export function ProjectChats({ chats }: { chats: ProjectChatEntry[] }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [showAll, setShowAll] = useState(false)
  if (chats.length === 0) return null
  const shown = showAll ? chats : chats.slice(0, PROJECT_CHATS_PREVIEW)
  const hiddenCount = chats.length - PROJECT_CHATS_PREVIEW

  return (
    <div className={styles.section}>
      <button
        type="button"
        className={styles.header}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <ChevronDown size={12} className={open ? undefined : styles.closed} aria-hidden />
        <span className={styles.label}>{t('ui.sidebar.chats')}</span>
        <span className={styles.count}>{chats.length}</span>
      </button>
      <Collapse open={open}>
        <div className={styles.list}>
          {shown.map((chat) => {
            const title = chat.title.trim() || t('ui.sidebar.chatUntitled')
            return (
              <button
                key={chat.id}
                type="button"
                className={styles.row}
                onClick={() => openProjectChat(chat.id)}
                title={title}
              >
                <span className={styles.icon}>
                  <ChatSessionIcon agent={chat.agent} size={11} />
                </span>
                <span className={styles.title}>{title}</span>
              </button>
            )
          })}
          {hiddenCount > 0 ? (
            <button
              type="button"
              className={styles.more}
              onClick={() => setShowAll((value) => !value)}
            >
              {showAll
                ? t('ui.sidebar.chatsShowLess')
                : t('ui.sidebar.chatsShowAll', { count: chats.length })}
            </button>
          ) : null}
        </div>
      </Collapse>
    </div>
  )
}
