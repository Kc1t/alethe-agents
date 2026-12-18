import { MessageSquare } from 'lucide-react'

import type { ChatAgent } from '../../lib/types'
import { ChatAgentIcon } from '../ChatView/ChatAgentIcon'
import styles from './ChatSessionIcon.module.css'

export function ChatSessionIcon({ agent, size = 12 }: { agent: ChatAgent; size?: number }) {
  return (
    <span className={styles.icon} style={{ width: size + 3, height: size + 3 }}>
      <span className={styles.logo}>
        <ChatAgentIcon agent={agent} size={size} />
      </span>
      <MessageSquare className={styles.bubble} size={8} strokeWidth={2.5} />
    </span>
  )
}
