import { Button } from '../../components/ui/Button'
import { cx } from '../../components/ui/cx'
import { usePolling } from '../../hooks/usePolling'
import { useT } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'
import { computerState, STATE_KEYS } from './computers.text'
import boardStyles from './ComputersBoard.module.css'
import styles from './ComputersSidebar.module.css'
import { COMPUTERS_MODAL_ID } from './manifest'
import { useComputersStore } from './store'

const STATUS_REFRESH_MS = 30_000

/** Which linked computers answer, and the way into the Computers screen. */
export function ComputersSidebar() {
  const t = useT()
  const computers = useComputersStore((state) => state.computers)
  const statuses = useComputersStore((state) => state.statuses)
  const refresh = useComputersStore((state) => state.refresh)
  const openModal = useUiStore((state) => state.openModal_)
  usePolling(() => void refresh(), STATUS_REFRESH_MS)

  return (
    <div className={styles.sidebar}>
      {computers.length > 0 ? (
        <ul className={styles.list}>
          {computers.map((computer) => {
            const state = computerState(statuses[computer.id])
            return (
              <li className={styles.computer} key={computer.id}>
                <span className={cx(boardStyles.dot, boardStyles[state])} aria-hidden="true" />
                <span className={styles.name}>{computer.name}</span>
                <span className={styles.state}>{t(STATE_KEYS[state])}</span>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className={styles.empty}>{t('computers.noneLinked')}</p>
      )}
      <Button type="button" onClick={() => openModal(COMPUTERS_MODAL_ID)}>
        {t(computers.length > 0 ? 'computers.open' : 'computers.link')}
      </Button>
    </div>
  )
}
