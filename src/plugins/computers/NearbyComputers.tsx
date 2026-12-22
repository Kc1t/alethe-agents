import { Button } from '../../components/ui/Button'
import { type MessageKey, useT } from '../../lib/i18n'
import type { LinkDeskNetwork } from '../../lib/tauri'
import { systemName } from './computers.text'
import styles from './NearbyComputers.module.css'
import { useComputersStore } from './store'

const EMPTY_KEYS = {
  lan: 'computers.nearbyEmpty',
  tailscale: 'computers.nearbyTailscale',
  none: 'computers.nearbyNone',
  blocked: 'computers.nearbyBlocked',
} as const satisfies Record<LinkDeskNetwork, MessageKey>

/** The computers with this screen open on the same network. They come and go by themselves. */
export function NearbyComputers() {
  const t = useT()
  const desk = useComputersStore((state) => state.desk)
  const asking = useComputersStore((state) => state.asking)
  const isBusy = useComputersStore((state) => state.isBusy)
  const ask = useComputersStore((state) => state.ask)
  if (!desk) return null

  return (
    <section className={styles.nearby}>
      <h3 className={styles.title}>{t('computers.nearby')}</h3>
      {desk.nearby.length > 0 ? (
        <ul className={styles.list}>
          {desk.nearby.map((computer) => (
            <li className={styles.computer} key={computer.id}>
              <span className={styles.name}>{computer.name}</span>
              <span className={styles.system}>{systemName(computer.platform)}</span>
              <Button
                type="button"
                variant="primary"
                size="sm"
                aria-label={t('computers.askOne', { name: computer.name })}
                disabled={isBusy || desk.outgoing !== null || desk.incoming !== null}
                onClick={() => void ask(computer.id)}
              >
                {t(asking === computer.id ? 'computers.asking' : 'computers.ask')}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.empty}>{t(EMPTY_KEYS[desk.network])}</p>
      )}
    </section>
  )
}
