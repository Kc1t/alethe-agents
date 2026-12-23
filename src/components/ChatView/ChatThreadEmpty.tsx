import { getGreeting } from '../../lib/greeting'
import { useT } from '../../lib/i18n'
import type { ChatConversation } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { ChatAgentIcon } from './ChatAgentIcon'
import styles from './ChatThreadEmpty.module.css'

const LOGO_SIZE = 44

type ChatThreadEmptyProps = { conv: ChatConversation; busy: boolean }

export function ChatThreadEmpty({ conv, busy }: ChatThreadEmptyProps) {
  const t = useT()
  const language = useProjectsStore((s) => s.preferences.language)
  const displayName = useProjectsStore((s) => s.preferences.displayName)
  if (conv.messages.length > 0 || conv.handoff || conv.sessionId || busy) return null
  const firstName = displayName.trim().split(/\s+/)[0] ?? ''
  const greeting = getGreeting(new Date(), language)
  return (
    <div className={styles.fresh}>
      <ChatAgentIcon agent={conv.agent} size={LOGO_SIZE} />
      <h2 className={styles.greeting}>
        {firstName ? t('chatMode.fresh.greeting', { greeting, name: firstName }) : greeting}
      </h2>
      <p className={styles.prompt}>{t('chatMode.fresh.prompt')}</p>
    </div>
  )
}
