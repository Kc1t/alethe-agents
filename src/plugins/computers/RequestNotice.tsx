import { Button } from '../../components/ui/Button'
import { useT } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'
import { COMPUTERS_MODAL_ID } from './manifest'
import styles from './RequestNotice.module.css'
import { useComputersStore } from './store'

/**
 * Another computer asked to link while the Computers screen is closed. It cannot be accepted from
 * here, where the number is not on screen.
 */
export function RequestNotice() {
  const t = useT()
  const request = useComputersStore((state) => state.desk?.incoming)
  const answer = useComputersStore((state) => state.answer)
  const isScreenOpen = useUiStore((state) => state.openModal === COMPUTERS_MODAL_ID)
  const openModal = useUiStore((state) => state.openModal_)
  if (!request || request.accepted || isScreenOpen) return null

  return (
    <div className={styles.notice} role="alert">
      <strong>{t('computers.incomingTitle', { name: request.name })}</strong>
      <div className={styles.actions}>
        <Button type="button" size="sm" onClick={() => void answer(false)}>
          {t('computers.refuse')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="primary"
          onClick={() => openModal(COMPUTERS_MODAL_ID)}
        >
          {t('computers.see')}
        </Button>
      </div>
    </div>
  )
}
