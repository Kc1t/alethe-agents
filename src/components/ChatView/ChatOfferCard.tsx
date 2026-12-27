import { ArrowUpRight } from 'lucide-react'
import { useState } from 'react'

import { useT } from '../../lib/i18n'
import type { ChatAgent, ChatConversation, ChatToolBlock } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'
import { conversationById } from '../../stores/chatStore.records'
import { useProjectsStore } from '../../stores/projectsStore'
import { ChatAgentIcon } from './ChatAgentIcon'
import styles from './ChatOfferCard.module.css'
import { agentName } from './chatOptions'
import { formatTokens } from './format'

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

type ChatOfferCardProps = { tool: ChatToolBlock; conversationId: string }

export function ChatOfferCard({ tool, conversationId }: ChatOfferCardProps) {
  const conv = useChatStore((s) => conversationById(s.conversations, conversationId))
  return conv ? <OfferCard tool={tool} conv={conv} /> : null
}

function OfferCard({ tool, conv }: { tool: ChatToolBlock; conv: ChatConversation }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const title = text(tool.input.title)
  const brief = text(tool.input.brief)
  const reason = text(tool.input.reason)
  const role = text(tool.input.role)
  const requested = text(tool.input.agent)
  const agent: ChatAgent = requested === 'claude' || requested === 'codex' ? requested : conv.agent
  const answer = conv.offers?.[tool.id]
  const opened = useChatStore((s) => conversationById(s.conversations, answer ?? null))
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

  if (answer !== undefined) {
    return (
      <div className={styles.fork}>
        <div className={styles.line}>
          {answer === null ? (
            <span>{t('chatMode.offer.kept')}</span>
          ) : (
            <>
              <span>{t('chatMode.offer.forked')}</span>
              {opened ? (
                <button type="button" className={styles.link} onClick={reveal}>
                  <ChatAgentIcon agent={opened.agent} size={11} />
                  {opened.title}
                  <ArrowUpRight size={11} />
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>
    )
  }

  const briefTokens = Math.max(1, Math.round(brief.length / 4))
  const used = conv.context?.used

  return (
    <div className={styles.fork}>
      <div className={styles.line}>
        <span>{t('chatMode.offer.fork')}</span>
      </div>
      <div className={styles.suggestion}>
        <ChatAgentIcon agent={conv.agent} size={14} />
        <div className={styles.suggestionText}>
          <p>
            <b>{t('chatMode.offer.suggestion', { agent: agentName(t, conv.agent) })}</b>
            {reason ? <span> · {reason}</span> : null}
          </p>
          <p className={styles.saves}>
            {used
              ? t('chatMode.offer.saves', {
                  used: formatTokens(used),
                  brief: formatTokens(briefTokens),
                })
              : t('chatMode.offer.savesBrief', { brief: formatTokens(briefTokens) })}
          </p>
        </div>
      </div>
      <div className={styles.box}>
        <span className={styles.agent}>
          <ChatAgentIcon agent={agent} size={18} />
        </span>
        <span className={styles.txt}>
          <span className={styles.headline}>
            {role
              ? t('chatMode.offer.startRole', { role })
              : t('chatMode.offer.start', { agent: agentName(t, agent) })}
          </span>
          <span className={styles.sub}>
            {title ? <span className={styles.title}>{title}</span> : null}
            <button
              type="button"
              className={styles.briefToggle}
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
            >
              {t(open ? 'chatMode.offer.hideBrief' : 'chatMode.offer.showBrief')}
            </button>
          </span>
        </span>
        <span className={styles.actions}>
          <button
            type="button"
            className={styles.dismiss}
            onClick={() => useChatStore.getState().dismissOffer(conv.id, tool.id)}
          >
            {t('chatMode.offer.dismiss')}
          </button>
          <button type="button" className={styles.accept} onClick={accept}>
            {t('chatMode.offer.accept')}
          </button>
        </span>
      </div>
      {open ? <pre className={styles.brief}>{brief}</pre> : null}
    </div>
  )
}
