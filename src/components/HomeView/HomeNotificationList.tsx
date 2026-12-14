import { Bell, CheckCircle2 } from 'lucide-react'

import { formatRelativeTimestamp } from '../../lib/greeting'
import { useT } from '../../lib/i18n'
import type { AgentType, BuiltinAgentType, Locale, Theme } from '../../lib/types'
import type { InAppToast } from '../../stores/uiStore'
import { EmptyState } from '../EmptyState'
import { AgentIcon } from '../icons/AgentIcons'
import styles from './HomeNotificationList.module.css'

const NOTIFICATIONS_LIMIT = 5

const NOTIF_AGENT_CLASS: Record<BuiltinAgentType, string> = {
  claude: styles.notifClaude,
  codex: styles.notifCodex,
  copilot: styles.notifCodex,
  cursor: styles.notifCursor,
  antigravity: styles.notifAntigravity,
  shell: styles.notifShell,
  wsl: styles.notifShell,
  opencode: styles.notifOpencode,
  freebuff: styles.notifFreebuff,
  mimo: styles.notifMimo,
  kiro: styles.notifKiro,
  kimi: styles.notifKimi,
  grok: styles.notifGrok,
  codewhale: styles.notifCodewhale,
}

function notifAgentClass(agent: AgentType): string {
  return NOTIF_AGENT_CLASS[agent as BuiltinAgentType] ?? styles.notifShell
}

type Props = {
  notifications: InAppToast[]
  now: Date
  language: Locale
  theme: Theme
}

/** The latest notifications on Home, or an all-clear when there are none. */
export function HomeNotificationList({ notifications, now, language, theme }: Props) {
  const t = useT()
  return notifications.length > 0 ? (
    <ul className={styles.notifList}>
      {notifications.slice(0, NOTIFICATIONS_LIMIT).map((n) => (
        <li key={n.id} className={styles.notifItem}>
          <span
            className={`${styles.notifIcon} ${
              n.agent ? notifAgentClass(n.agent) : styles.notifNeutral
            }`}
          >
            {n.agent ? <AgentIcon type={n.agent} size={14} theme={theme} /> : <Bell size={13} />}
          </span>
          <span className={styles.notifBody}>
            <span className={styles.notifTitle}>{n.title}</span>
            <span className={styles.notifText}>{n.body}</span>
          </span>
          <span className={styles.notifTime}>
            {formatRelativeTimestamp(n.createdAt, now.getTime(), language)}
          </span>
        </li>
      ))}
    </ul>
  ) : (
    <EmptyState
      compact
      tone="positive"
      icon={<CheckCircle2 size={18} />}
      title={t('home.notificationsEmptyTitle')}
      description={t('home.notificationsEmptyDesc')}
    />
  )
}
