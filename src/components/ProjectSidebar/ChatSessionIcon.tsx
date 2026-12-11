import { MessageSquare } from 'lucide-react'

import type { ChatAgent } from '../../lib/types'
import { ChatAgentIcon } from '../ChatView/ChatAgentIcon'
import styles from './ChatSessionIcon.module.css'

export function ChatSessionIcon({ agent }: { agent: ChatAgent }) {
  return (
    <span className={styles.icon}>
      <span className={styles.logo}>
        <ChatAgentIcon agent={agent} size={12} />
      </span>
      <MessageSquare className={styles.bubble} size={8} strokeWidth={2.5} />
    </span>
  )
}
