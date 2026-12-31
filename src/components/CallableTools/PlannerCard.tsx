import { Workflow } from 'lucide-react'
import type { CSSProperties } from 'react'

import { useT } from '../../lib/i18n'
import styles from './PlannerCard.module.css'

/** Where the map starts. Alone, it has nothing left to call. */
export function PlannerCard({ style, isAlone }: { style?: CSSProperties; isAlone: boolean }) {
  const t = useT()
  return (
    <div className={styles.card} style={style}>
      <Workflow size={17} aria-hidden />
      <span className={styles.text}>
        <strong>{t('callable.planner')}</strong>
        <small>{t(isAlone ? 'callable.plannerAlone' : 'callable.plannerAll')}</small>
      </span>
    </div>
  )
}
