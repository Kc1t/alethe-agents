import { Check, GitBranch } from 'lucide-react'
import type { ReactElement } from 'react'

import { GhostLine } from '../../components/ui/EmptyPreview'
import styles from './GitEmptyArt.module.css'

const GHOST_CHANGES = [
  { status: 'M', width: '64%' },
  { status: 'A', width: '48%' },
  { status: 'D', width: '40%' },
] as const

const GHOST_COMMITS = ['70%', '52%', '62%'] as const

export function GhostChanges(): ReactElement {
  return (
    <div className={styles.frame}>
      <div className={styles.bar}>
        <GitBranch size={13} />
        <GhostLine width="38%" />
      </div>
      {GHOST_CHANGES.map((change, index) => (
        <div key={index} className={styles.row}>
          <span className={styles.badge}>{change.status}</span>
          <GhostLine width={change.width} />
        </div>
      ))}
    </div>
  )
}

export function GhostGraph(): ReactElement {
  return (
    <div className={styles.frame}>
      {GHOST_COMMITS.map((width, index) => (
        <div key={width} className={styles.commit}>
          <span className={styles.rail} data-first={index === 0 || undefined} />
          <div className={styles.lines}>
            <GhostLine width={width} />
            <GhostLine width="30%" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function GhostClean(): ReactElement {
  return (
    <div className={styles.clean}>
      <span className={styles.check}>
        <Check size={14} />
      </span>
      <div className={styles.lines}>
        <GhostLine width="58%" />
        <GhostLine width="36%" />
      </div>
    </div>
  )
}
