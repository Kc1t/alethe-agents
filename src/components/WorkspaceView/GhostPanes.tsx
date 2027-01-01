import type { ReactElement } from 'react'

import { GhostLine } from '../ui/EmptyPreview'
import styles from './GhostPanes.module.css'

function GhostPane({ name, lines }: { name: string; lines: string[] }): ReactElement {
  return (
    <div className={styles.pane}>
      <div className={styles.head}>
        <span className={styles.dot} />
        <GhostLine width={name} />
      </div>
      <div className={styles.body}>
        {lines.map((width, index) => (
          <GhostLine key={index} width={width} />
        ))}
      </div>
    </div>
  )
}

/** Faded terminals side by side, the way a project opens. */
export function GhostPanes(): ReactElement {
  return (
    <div className={styles.grid}>
      <GhostPane name="84px" lines={['62%', '78%', '46%', '70%', '38%']} />
      <div className={styles.stack}>
        <GhostPane name="60px" lines={['74%', '52%']} />
        <GhostPane name="72px" lines={['58%', '80%']} />
      </div>
    </div>
  )
}
