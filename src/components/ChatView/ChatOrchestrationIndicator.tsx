import { Network } from 'lucide-react'
import type { ReactElement, RefObject } from 'react'

import type { PlannerActivity } from '../../hooks/usePlannerJobs'
import { useT } from '../../lib/i18n'
import { ORCHESTRATION_CARD_ATTR, useOrchestrationCard } from './chatOrchestrationCard'
import styles from './ChatOrchestrationIndicator.module.css'
import { ChatSpinner } from './ChatSpinner'

type ChatOrchestrationIndicatorProps = {
  conversationId: string
  activity: PlannerActivity
  scopeRef: RefObject<HTMLElement | null>
}

export function ChatOrchestrationIndicator({
  conversationId,
  activity,
  scopeRef,
}: ChatOrchestrationIndicatorProps): ReactElement | null {
  const t = useT()
  const reveal = useOrchestrationCard((s) => s.reveal)
  if (activity.total === 0) return null
  const status =
    activity.blocked > 0
      ? t('orchestration.badge.waiting', { count: activity.blocked })
      : activity.running > 0
        ? t('orchestration.badge.running', { count: activity.running })
        : t('orchestration.badge.settled')
  const showCard = () => {
    reveal(conversationId)
    requestAnimationFrame(() => {
      const card = scopeRef.current?.querySelector(
        `[${ORCHESTRATION_CARD_ATTR}="${CSS.escape(conversationId)}"]`,
      )
      card?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  }

  return (
    <button
      type="button"
      className={styles.indicator}
      onClick={showCard}
      title={t('orchestration.indicator.title', { count: activity.total, status })}
      aria-label={t('orchestration.indicator.title', { count: activity.total, status })}
    >
      <Network size={13} />
      <span>{activity.total}</span>
      {activity.blocked > 0 ? (
        <i className={`${styles.dot} ${styles.waiting}`} />
      ) : activity.running > 0 ? (
        <ChatSpinner size={10} />
      ) : (
        <i className={`${styles.dot} ${styles.done}`} />
      )}
    </button>
  )
}
