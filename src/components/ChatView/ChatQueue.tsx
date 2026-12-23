import { Paperclip, X } from 'lucide-react'

import { joinsRunningTurn } from '../../lib/chat/chatInterject'
import { useT } from '../../lib/i18n'
import { type QueuedMessage, useChatStore } from '../../stores/chatStore'
import styles from './ChatQueue.module.css'

type ChatQueueProps = {
  queued: QueuedMessage[]
  busy: boolean
  onUnqueue: (id: string) => void
  /** Null while nothing can join: a `!` command runs, or the agent takes no message mid-turn. */
  onSendQueued: ((id: string) => void) | null
}

export function ChatQueue({ queued, busy, onUnqueue, onSendQueued }: ChatQueueProps) {
  const t = useT()
  const steering = useChatStore((state) => state.steering)
  if (queued.length === 0) return null
  return (
    <div className={styles.queue}>
      <span className={styles.queueHead}>
        {t('chatMode.queue.title', { count: queued.length })}
      </span>
      {queued.map((item) => (
        <div key={item.id} className={styles.queueItem} title={item.text}>
          <span className={styles.queueText}>{item.text}</span>
          {item.attachments.length > 0 ? (
            <span className={styles.queueMeta}>
              <Paperclip size={11} />
              {item.attachments.length}
            </span>
          ) : null}
          {steering[item.id] ? (
            <span className={styles.queueMeta}>{t('chatMode.queue.sending')}</span>
          ) : (
            <>
              {onSendQueued && (!busy || joinsRunningTurn(item.text)) ? (
                <button
                  type="button"
                  className={styles.queueSend}
                  onClick={() => onSendQueued(item.id)}
                  title={busy ? t('chatMode.queue.sendNowHint') : undefined}
                >
                  {t('chatMode.queue.sendNow')}
                </button>
              ) : null}
              <button
                type="button"
                className={styles.queueRemove}
                onClick={() => onUnqueue(item.id)}
                title={t('chatMode.queue.remove')}
                aria-label={t('chatMode.queue.remove')}
              >
                <X size={11} />
              </button>
            </>
          )}
        </div>
      ))}
    </div>
  )
}
