import { firstLine } from '../../lib/chat/chatOrchestration'
import { isShellMessage } from '../../lib/chat/chatShell'
import { useT } from '../../lib/i18n'
import type { ChatConversation } from '../../lib/types'
import styles from './ChatOutline.module.css'
import { outlineTarget, useActiveOutline } from './useActiveOutline'
import { useChatVisible } from './useChatVisible'

const MIN_ITEMS = 2
const DENSE_ITEMS = 18
const LABEL_CHARS = 56

type OutlineItem = { id: string; label: string }

function outlineItems(conv: ChatConversation): OutlineItem[] {
  return conv.messages.flatMap((message) =>
    message.role === 'user' && !isShellMessage(message) && message.text.trim()
      ? [{ id: message.id, label: firstLine(message.text, LABEL_CHARS) }]
      : [],
  )
}

export function ChatOutline({
  conv,
  scroller,
}: {
  conv: ChatConversation
  scroller: HTMLElement | null
}) {
  const t = useT()
  const items = outlineItems(conv)
  const visible = useChatVisible()
  const active = useActiveOutline(
    scroller,
    items.map((item) => item.id),
    visible,
  )
  if (items.length < MIN_ITEMS || !scroller) return null
  const jump = (id: string) =>
    outlineTarget(scroller, id)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  return (
    <nav
      className={`${styles.outline} ${items.length > DENSE_ITEMS ? styles.dense : ''}`}
      aria-label={t('chatMode.outline')}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`${styles.item} ${item.id === active ? styles.active : ''}`}
          aria-current={item.id === active ? 'location' : undefined}
          onClick={() => jump(item.id)}
          title={item.label}
        >
          <span className={styles.line} />
          <span className={styles.label}>{item.label}</span>
        </button>
      ))}
    </nav>
  )
}
