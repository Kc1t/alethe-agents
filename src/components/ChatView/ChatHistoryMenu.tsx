import { History, Plus, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { useT } from '../../lib/i18n'
import { useChatStore } from '../../stores/chatStore'
import { hasMessages } from '../../stores/chatStore.persistence'
import { ChatAgentIcon } from './ChatAgentIcon'
import styles from './ChatHistoryMenu.module.css'
import viewStyles from './ChatView.module.css'

const HISTORY_LIMIT = 40

export function ChatHistoryMenu({
  openRequest = 0,
  pane,
  conversationId,
  projectId,
}: {
  openRequest?: number
  pane: string
  conversationId: string | null
  projectId: string | null
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLSpanElement>(null)
  const { conversations, gridPanes, bindGridPane, newConversation } = useChatStore(
    useShallow((s) => ({
      conversations: s.conversations,
      gridPanes: s.gridPanes,
      bindGridPane: s.bindGridPane,
      newConversation: s.newConversation,
    })),
  )

  useEffect(() => {
    if (openRequest > 0) setOpen(true)
  }, [openRequest])

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const items = useMemo(() => {
    const elsewhere = new Set(
      Object.entries(gridPanes)
        .filter(([key, id]) => key !== pane && id)
        .map(([, id]) => id),
    )
    const needle = query.trim().toLowerCase()
    return conversations
      .filter(
        (conv) =>
          hasMessages(conv) &&
          !elsewhere.has(conv.id) &&
          (!projectId || conv.projectId === projectId) &&
          (!needle || conv.title.toLowerCase().includes(needle)),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, HISTORY_LIMIT)
  }, [conversations, gridPanes, pane, projectId, query])

  const pick = (id: string) => {
    bindGridPane(pane, id)
    setOpen(false)
  }

  return (
    <span className={styles.root} ref={rootRef}>
      <button
        type="button"
        className={`${viewStyles.iconBtn} ${open ? viewStyles.iconBtnOn : ''}`}
        onClick={() => setOpen((value) => !value)}
        title={t('chatMode.history')}
        aria-label={t('chatMode.history')}
        aria-expanded={open}
      >
        <History size={14} />
      </button>
      {open ? (
        <div className={styles.menu} role="menu">
          <label className={styles.search}>
            <Search size={13} />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('chatMode.search')}
            />
          </label>
          <button
            type="button"
            className={styles.row}
            onClick={() => {
              newConversation(pane)
              setOpen(false)
            }}
          >
            <Plus size={13} />
            <span className={styles.title}>{t('chatMode.new')}</span>
          </button>
          <div className={styles.list}>
            {items.length === 0 ? (
              <div className={styles.empty}>
                {query ? t('chatMode.list.noMatch') : t('chatMode.list.empty')}
              </div>
            ) : (
              items.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  className={`${styles.row} ${conv.id === conversationId ? styles.current : ''}`}
                  onClick={() => pick(conv.id)}
                  title={conv.title}
                >
                  <ChatAgentIcon agent={conv.agent} size={13} />
                  <span className={styles.title}>{conv.title}</span>
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}
    </span>
  )
}
