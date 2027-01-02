import type { ReactElement, ReactNode } from 'react'

import { cx } from '../cx'
import styles from './EmptyPreview.module.css'

type Props = {
  /** A faded drawing of what will live here, or an icon when there is nothing to foresee. */
  art: ReactNode
  title: string
  description?: string
  /** What to do next: buttons and links. */
  children?: ReactNode
  className?: string
  size?: 'default' | 'compact'
}

/** An empty screen with no box around it: what belongs here, one sentence and the way to start. */
export function EmptyPreview({
  art,
  title,
  description,
  children,
  className,
  size = 'default',
}: Props): ReactElement {
  return (
    <div className={cx(styles.root, size === 'compact' && styles.compact, className)}>
      <div className={styles.art} aria-hidden>
        {art}
      </div>
      <h2 className={styles.title}>{title}</h2>
      {description ? <p className={styles.description}>{description}</p> : null}
      {children ? <div className={styles.actions}>{children}</div> : null}
    </div>
  )
}

/** Stands for a line of text in the faded drawing. */
export function GhostLine({ width }: { width: string }): ReactElement {
  return <span className={styles.line} style={{ width }} />
}
