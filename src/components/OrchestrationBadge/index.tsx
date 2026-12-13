import { Network } from 'lucide-react'

import { openPlannerActivity, type PlannerActivity } from '../../hooks/usePlannerJobs'
import { useT } from '../../lib/i18n'
import { DotmCircular2 } from '../ui/dotm-circular-2'
import styles from './OrchestrationBadge.module.css'

export function OrchestrationBadge({
  activity,
  plannerIds,
  terminalId,
  variant = 'chip',
}: {
  activity: PlannerActivity
  plannerIds: string[]
  terminalId: string
  variant?: 'chip' | 'card' | 'mini'
}) {
  const t = useT()
  if (activity.total === 0) return null
  const busy = activity.running > 0
  const status =
    activity.blocked > 0
      ? t('orchestration.badge.waiting', { count: activity.blocked })
      : busy
        ? t('orchestration.badge.running', { count: activity.running })
        : t('orchestration.badge.settled')
  const title = t('orchestration.badge.title', {
    done: activity.settled,
    total: activity.total,
    status,
  })
  const icon =
    busy && variant !== 'mini' ? (
      <DotmCircular2 size={12} dotSize={2} cellPadding={1} speed={1.2} bloom ariaLabel={status} />
    ) : (
      <Network size={12} />
    )

  return (
    <button
      type="button"
      className={`${styles.badge} ${styles[variant]} ${activity.blocked > 0 ? styles.blocked : ''} ${busy ? styles.busy : ''}`}
      onClick={(event) => {
        event.stopPropagation()
        openPlannerActivity(plannerIds, terminalId)
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      title={title}
      aria-label={title}
    >
      <span className={styles.icon}>{icon}</span>
      {variant === 'card' ? (
        <>
          <span className={styles.label}>{t('orchestration.badge.label')}</span>
          <span className={styles.sep}>·</span>
          <span>{t('orchestration.badge.workers', { count: activity.total })}</span>
          <span className={styles.sep}>·</span>
          <span className={styles.status}>{status}</span>
          <span className={styles.open}>{t('orchestration.badge.open')}</span>
        </>
      ) : (
        <span className={styles.count}>
          {activity.settled}/{activity.total}
        </span>
      )}
    </button>
  )
}
