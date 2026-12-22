import type { CSSProperties } from 'react'

import { useT } from '../../lib/i18n'
import styles from './ComputersBoard.module.css'
import { LinkedScreen, OwnScreen } from './ComputerScreen'
import { useComputersStore } from './store'

const CENTRE: CSSProperties = { gridColumn: 2, gridRow: 2 }

/** The sides first, then the corners: as many places as computers can be linked. */
const PLACES: readonly CSSProperties[] = [
  { gridColumn: 1, gridRow: 2 },
  { gridColumn: 3, gridRow: 2 },
  { gridColumn: 2, gridRow: 1 },
  { gridColumn: 2, gridRow: 3 },
  { gridColumn: 1, gridRow: 1 },
  { gridColumn: 3, gridRow: 1 },
  { gridColumn: 1, gridRow: 3 },
  { gridColumn: 3, gridRow: 3 },
]

/** This computer in the middle and the linked ones around it, as screens on a desk. */
export function ComputersBoard() {
  const t = useT()
  const here = useComputersStore((state) => state.desk?.here)
  const computers = useComputersStore((state) => state.computers)
  const statuses = useComputersStore((state) => state.statuses)
  const isBusy = useComputersStore((state) => state.isBusy)
  const remove = useComputersStore((state) => state.remove)

  return (
    <div className={styles.board}>
      <ul className={styles.grid} aria-label={t('computers.title')}>
        <OwnScreen name={here?.name ?? ''} platform={here?.platform ?? ''} style={CENTRE} />
        {computers.slice(0, PLACES.length).map((computer, index) => (
          <LinkedScreen
            key={computer.id}
            computer={computer}
            status={statuses[computer.id]}
            style={PLACES[index] ?? CENTRE}
            isBusy={isBusy}
            onRemove={() => void remove(computer.id)}
          />
        ))}
      </ul>
      {computers.length === 0 ? <p className={styles.empty}>{t('computers.noneLinked')}</p> : null}
    </div>
  )
}
