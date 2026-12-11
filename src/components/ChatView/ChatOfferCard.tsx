import { MessageSquarePlus } from 'lucide-react'
import { useState } from 'react'

import { useT } from '../../lib/i18n'
import type { ChatAgent, ChatConversation, ChatToolBlock } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { ChatAgentIcon } from './ChatAgentIcon'
import styles from './ChatOfferCard.module.css'

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function gridProjectOf(conversationId: string): string | null {
  for (const project of useProjectsStore.getState().projects) {
    if (project.terminals.some((terminal) => terminal.chatConversationId === conversationId)) {
      return project.id
    }
  }
  return null
}

// Shows the new chat next to the one that offered it: in the project grid or as a chat view split
function showBeside(source: ChatConversation, id: string, title: string) {
  const chats = useChatStore.getState()
  const inGrid = Object.values(chats.gridPanes).includes(source.id)
  const projectId = gridProjectOf(source.id) ?? (inGrid ? null : source.projectId)
  if (projectId && (inGrid || !chats.panes.includes(source.id))) {
    useProjectsStore
      .getState()
      .createChatPane(projectId, { conversationId: id, name: title, cwd: source.cwd })
    return
  }
  chats.openBeside(source.id, id)
}

export function ChatOfferCard({ tool, conv }: { tool: ChatToolBlock; conv: ChatConversation }) {
  const t = useT()
  const [briefOpen, setBriefOpen] = useState(false)
  const title = text(tool.input.title)
  const brief = text(tool.input.brief)
  const reason = text(tool.input.reason)
  const requested = text(tool.input.agent)
  const agent: ChatAgent =
    requested === 'claude' || requested === 'codex' ? requested : conv.agent
  const answer = conv.offers?.[tool.id]
  const opened = useChatStore((s) =>
    answer ? s.conversations.find((item) => item.id === answer) : undefined,
  )
  if (!brief) return null

  const accept = () => {
    const id = useChatStore.getState().spinOff(conv.id, tool.id, { title, brief, agent })
    if (id) showBeside(conv, id, title)
  }

  const reveal = () => {
    if (!opened) return
    const chats = useChatStore.getState()
    const shown =
      chats.panes.includes(opened.id) || Object.values(chats.gridPanes).includes(opened.id)
    if (!shown && gridProjectOf(opened.id) === null) showBeside(conv, opened.id, opened.title)
  }

  return (
    <div className={styles.card}>
      <div className={styles.head}>
        <MessageSquarePlus size={14} />
        <span className={styles.label}>{t('chatMode.offer.title')}</span>
        {title ? <span className={styles.name}>{title}</span> : null}
      </div>
      {reason ? <p className={styles.reason}>{reason}</p> : null}
      <button
        type="button"
        className={styles.briefToggle}
        aria-expanded={briefOpen}
        onClick={() => setBriefOpen((value) => !value)}
      >
        {t(briefOpen ? 'chatMode.offer.hideBrief' : 'chatMode.offer.showBrief')}
      </button>
      {briefOpen ? <pre className={styles.brief}>{brief}</pre> : null}
      {answer === undefined ? (
        <div className={styles.actions}>
          <button type="button" className={styles.accept} onClick={accept}>
            <ChatAgentIcon agent={agent} size={13} />
            {t('chatMode.offer.accept')}
          </button>
          <button
            type="button"
            className={styles.dismiss}
            onClick={() => useChatStore.getState().dismissOffer(conv.id, tool.id)}
          >
            {t('chatMode.offer.dismiss')}
          </button>
        </div>
      ) : answer === null ? (
        <div className={styles.outcome}>{t('chatMode.offer.dismissed')}</div>
      ) : (
        <div className={styles.outcome}>
          <span>{t('chatMode.offer.opened')}</span>
          {opened ? (
            <button type="button" className={styles.link} onClick={reveal}>
              {opened.title}
            </button>
          ) : null}
        </div>
      )}
    </div>
  )
}
