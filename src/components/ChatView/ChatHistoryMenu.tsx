import { History, Plus, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { useT } from '../../lib/i18n'
import { type ClaudeSessionMeta, listClaudeSessions } from '../../lib/tauri'
import { useChatStore } from '../../stores/chatStore'
import { hasMessages } from '../../stores/chatStore.persistence'
import { knownSessionIds } from '../../stores/chatStore.records'
import { ChatAgentIcon } from './ChatAgentIcon'
import styles from './ChatHistoryMenu.module.css'
import { sessionLabel, sessionWhen } from './chatPane.helpers'
import viewStyles from './ChatView.module.css'

const HISTORY_LIMIT = 40

type SessionRow = { session: ClaudeSessionMeta; label: string }

/**
 * Claude Code sessions of `cwd` (including ones written by the Claude desktop app), loaded each
 * time the menu opens so sessions started elsewhere since the last look show up. `null` while
 * loading.
 */
function useFolderSessions(cwd: string | null, open: boolean): ClaudeSessionMeta[] | null {
  const [sessions, setSessions] = useState<ClaudeSessionMeta[] | null>(null)
  useEffect(() => {
    if (!open || !cwd) return
    let cancelled = false
    setSessions(null)
    listClaudeSessions(cwd)
      .then((list) => {
        if (!cancelled) setSessions(list)
      })
      .catch((error) => {
        console.warn('[chat] claude sessions unavailable', error)
        if (!cancelled) setSessions([])
      })
    return () => {
      cancelled = true
    }
  }, [cwd, open])
  return sessions
}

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
  const { conversations, gridPanes, bindGridPane, newConversation, continueSession } = useChatStore(
    useShallow((s) => ({
      conversations: s.conversations,
      gridPanes: s.gridPanes,
      bindGridPane: s.bindGridPane,
      newConversation: s.newConversation,
      continueSession: s.continueSession,
    })),
  )
  const current = useMemo(
    () => conversations.find((conv) => conv.id === conversationId) ?? null,
    [conversations, conversationId],
  )
  // Only Claude chats can resume a Claude Code session; a draft already lists them itself.
  const sessionCwd = current?.agent === 'claude' && current.cwd ? current.cwd : null
  const folderSessions = useFolderSessions(sessionCwd, open)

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

  const needle = query.trim().toLowerCase()

  const items = useMemo(() => {
    const elsewhere = new Set(
      Object.entries(gridPanes)
        .filter(([key, id]) => key !== pane && id)
        .map(([, id]) => id),
    )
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
  }, [conversations, gridPanes, pane, projectId, needle])

  const sessionRows = useMemo<SessionRow[] | null>(() => {
    if (!folderSessions) return null
    const known = knownSessionIds(conversations)
    const rows: SessionRow[] = []
    for (const session of folderSessions) {
      if (known.has(session.id)) continue
      const label = sessionLabel(session)
      if (label === null) continue
      if (needle && !label.toLowerCase().includes(needle)) continue
      rows.push({ session, label })
      if (rows.length >= HISTORY_LIMIT) break
    }
    return rows
  }, [folderSessions, conversations, needle])

  const pick = (id: string) => {
    bindGridPane(pane, id)
    setOpen(false)
  }

  const resume = (row: SessionRow) => {
    if (!sessionCwd) return
    setOpen(false)
    continueSession(
      {
        agent: 'claude',
        cwd: sessionCwd,
        projectId: current?.projectId ?? null,
        sessionId: row.session.id,
        title: row.label,
      },
      false,
    )
      .then((id) => bindGridPane(pane, id))
      .catch((error) => console.warn('[chat] claude session resume failed', error))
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
            {sessionCwd ? (
              <div className={styles.heading}>{t('chatMode.history.conversations')}</div>
            ) : null}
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
            {sessionCwd ? (
              <section aria-label={t('chatMode.history.claudeSessions')}>
                <div className={styles.heading}>{t('chatMode.history.claudeSessions')}</div>
                {sessionRows === null ? (
                  <div className={styles.empty} role="status">
                    {t('chatMode.history.claudeLoading')}
                  </div>
                ) : sessionRows.length === 0 ? (
                  <div className={styles.empty}>
                    {query
                      ? t('chatMode.history.claudeNoMatch')
                      : t('chatMode.history.claudeEmpty')}
                  </div>
                ) : (
                  sessionRows.map((row) => (
                    <button
                      key={row.session.id}
                      type="button"
                      className={styles.row}
                      onClick={() => resume(row)}
                      title={row.label}
                    >
                      <History size={13} />
                      <span className={styles.title}>{row.label}</span>
                      <span className={styles.when}>{sessionWhen(row.session.modified_at_ms)}</span>
                    </button>
                  ))
                )}
              </section>
            ) : null}
          </div>
        </div>
      ) : null}
    </span>
  )
}
