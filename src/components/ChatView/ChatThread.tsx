import { ArrowDown, Check, Copy, Pencil, Undo2 } from 'lucide-react'
import { memo, type MutableRefObject, useCallback, useState } from 'react'

import { agentMessageBefore, isShellMessage } from '../../lib/chat/chatShell'
import { type ChatLive, IDLE_LIVE } from '../../lib/chat/chatStream'
import { useT } from '../../lib/i18n'
import type { ChatConversation } from '../../lib/types'
import { AssistantMessage } from './AssistantMessage'
import { ChatAgentIcon } from './ChatAgentIcon'
import { AttachmentChip } from './ChatComposer'
import { ChatVideoEmbeds, LinkedText } from './ChatMedia'
import { agentName } from './chatOptions'
import { ChatOutline } from './ChatOutline'
import { ChatShellMessage } from './ChatShellMessage'
import { ChatSpinner } from './ChatSpinner'
import styles from './ChatThread.module.css'
import { ChatThreadEmpty } from './ChatThreadEmpty'
import chatViewStyles from './ChatView.module.css'
import { formatStamp } from './format'
import { useStickToBottom } from './useStickToBottom'

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        })
      }}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
    </button>
  )
}

function lastPromptId(conv: ChatConversation): string | undefined {
  for (let index = conv.messages.length - 1; index >= 0; index -= 1) {
    if (conv.messages[index].role === 'user') return conv.messages[index].id
  }
  return undefined
}

function canRewind(conv: ChatConversation, index: number, busy: boolean): boolean {
  const message = conv.messages[index]
  if (busy || message?.role !== 'user' || message.shell) return false
  if (conv.agent === 'antigravity') return false
  if (conv.agent === 'codex') return Boolean(message.turnId)
  // Shell runs never reached the agent, so the turn before them is what it resumes from
  const previous = agentMessageBefore(conv.messages, index)
  if (!previous) return true
  return previous.role === 'assistant' && Boolean(previous.lastUuid) && Boolean(conv.sessionId)
}

export const ChatThread = memo(function ChatThread({
  elementRef,
  conv,
  live,
  onOpenSource,
  onRetry,
  onEdit,
  onRewind,
  onSignIn,
}: {
  elementRef?: MutableRefObject<HTMLElement | null>
  conv: ChatConversation
  live: ChatLive
  onOpenSource: (id: string) => void
  onRetry: () => void
  onEdit: (text: string) => void
  onRewind: (messageId: string) => void
  onSignIn?: () => void
}) {
  const t = useT()
  const stick = useStickToBottom(conv.id, lastPromptId(conv))
  const { setScrollElement } = stick
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const attachThread = useCallback(
    (element: HTMLElement | null) => {
      setScrollElement(element)
      setScroller(element)
      if (elementRef) elementRef.current = element
    },
    [elementRef, setScrollElement],
  )

  return (
    <div className={styles.threadWrap}>
      <section ref={attachThread} className={styles.thread}>
        <div ref={stick.setContentElement} className={chatViewStyles.col}>
          {conv.handoff ? (
            <div className={styles.handoffNote}>
              <ChatAgentIcon agent={conv.handoff.fromAgent} size={14} />
              <span>
                {t(conv.handoff.delivered ? 'chatMode.handoff.sent' : 'chatMode.handoff.pending', {
                  agent: agentName(t, conv.handoff.fromAgent),
                })}
              </span>
              <button type="button" onClick={() => onOpenSource(conv.handoff?.fromId ?? '')}>
                {conv.handoff.fromTitle}
              </button>
            </div>
          ) : null}
          {conv.messages.map((message, index) =>
            isShellMessage(message) ? (
              <ChatShellMessage
                key={message.id}
                message={message}
                running={live.busy && index === conv.messages.length - 1}
                onEdit={onEdit}
              />
            ) : message.role === 'user' ? (
              <div key={message.id} className={styles.msgUser} data-outline-id={message.id}>
                {message.attachments && message.attachments.length > 0 ? (
                  <div className={chatViewStyles.userAtt}>
                    {message.attachments.map((attachment) => (
                      <AttachmentChip key={attachment.path} attachment={attachment} />
                    ))}
                  </div>
                ) : null}
                <div className={styles.bubble}>
                  <LinkedText text={message.text} />
                </div>
                <ChatVideoEmbeds text={message.text} />
                <span className={styles.userFoot}>
                  <span className={styles.userActions}>
                    {canRewind(conv, index, live.busy) ? (
                      <button
                        type="button"
                        title={t('chatMode.rewind')}
                        aria-label={t('chatMode.rewind')}
                        onClick={() => onRewind(message.id)}
                      >
                        <Undo2 size={12} />
                      </button>
                    ) : null}
                    <CopyButton text={message.text} label={t('chatMode.copyPrompt')} />
                    <button
                      type="button"
                      title={t('chatMode.editPrompt')}
                      aria-label={t('chatMode.editPrompt')}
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
            ) : (
              <AssistantMessage
                key={message.id}
                message={message}
                conv={conv}
                live={index === conv.messages.length - 1 ? live : IDLE_LIVE}
                isLast={index === conv.messages.length - 1}
                onRetry={index === conv.messages.length - 1 ? onRetry : undefined}
                onSignIn={message.error ? onSignIn : undefined}
              />
            ),
          )}
        </div>
        <ChatThreadEmpty conv={conv} busy={live.busy} />
        {stick.away ? (
          <button
            type="button"
            className={styles.toBottom}
            onClick={stick.jumpToBottom}
            title={t('chatMode.scrollToBottom')}
            aria-label={t('chatMode.scrollToBottom')}
          >
            <ArrowDown size={14} />
            {live.busy ? <ChatSpinner /> : null}
          </button>
        ) : null}
      </section>
      <ChatOutline conv={conv} scroller={scroller} />
    </div>
  )
})
