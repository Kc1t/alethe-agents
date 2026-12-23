import { Paperclip, X } from 'lucide-react'

import { useT } from '../../lib/i18n'
import type { QueuedMessage } from '../../stores/chatStore'
import styles from './ChatQueue.module.css'

type ChatQueueProps = {
  queued: QueuedMessage[]
  busy: boolean
  onUnqueue: (id: string) => void
  onSendQueued: () => void
}

export function ChatQueue({ queued, busy, onUnqueue, onSendQueued }: ChatQueueProps) {
  const t = useT()
  if (queued.length === 0) return null
  return (
    <div className={styles.queue}>
      <span className={styles.queueHead}>
        {t('chatMode.queue.title', { count: queued.length })}
        {busy ? null : (
          <button type="button" className={styles.queueSend} onClick={onSendQueued}>
            {t('chatMode.queue.sendNow')}
          </button>
        )}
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
          <button
            type="button"
            className={styles.queueRemove}
            onClick={() => onUnqueue(item.id)}
            title={t('chatMode.queue.remove')}
            aria-label={t('chatMode.queue.remove')}
          >
            <X size={11} />
          </button>
        </div>
      ))}
    </div>
  )
}
