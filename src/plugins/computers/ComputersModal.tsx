import { useEffect } from 'react'

import {
  Disclosure,
  SettingRow,
  Switch,
} from '../../components/modals/preferences/orchestration/rowControls'
import { TrustedFolders } from '../../components/modals/preferences/orchestration/TrustedFolders'
import { Modal } from '../../components/ui/Modal'
import { usePolling } from '../../hooks/usePolling'
import { useT } from '../../lib/i18n'
import { turnOnForLinkedComputers } from '../../lib/remote/linkedRemoteControl'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { ComputersBoard } from './ComputersBoard'
import styles from './ComputersModal.module.css'
import { LinkRequests } from './LinkRequests'
import { COMPUTERS_MODAL_ID } from './manifest'
import { NearbyComputers } from './NearbyComputers'
import { PasteLinkForm } from './PasteLinkForm'
import { useComputersStore } from './store'

const STATUS_REFRESH_MS = 10_000
const MODAL_WIDTH = 620

/** While this is on screen, this computer looks for others and they find it. */
function useOpenDesk(): void {
  const setOpen = useComputersStore((state) => state.setOpen)
  const refresh = useComputersStore((state) => state.refresh)
  useEffect(() => {
    setOpen(true)
    return () => setOpen(false)
  }, [setOpen])
  usePolling(() => void refresh(), STATUS_REFRESH_MS)
}

function WorkHereSettings() {
  const t = useT()
  const isAllowed = useProjectsStore((state) => state.preferences.remoteAllowComputerControl)
  const setPreferences = useProjectsStore((state) => state.setPreferences)

  const allow = (next: boolean) => {
    setPreferences({ remoteAllowComputerControl: next })
    if (next) void turnOnForLinkedComputers()
  }

  return (
    <div className={styles.settings}>
      <SettingRow label={t('computers.allow')} hint={t('computers.allowHint')}>
        <Switch checked={isAllowed} label={t('computers.allow')} onChange={allow} />
      </SettingRow>
      {isAllowed ? <TrustedFolders /> : null}
    </div>
  )
}

export function ComputersModal() {
  const t = useT()
  const isOpen = useUiStore((state) => state.openModal === COMPUTERS_MODAL_ID)
  const closeModal = useUiStore((state) => state.closeModal)
  const error = useComputersStore((state) => state.error)
  useOpenDesk()

  return (
    <Modal open={isOpen} onClose={closeModal} title={t('computers.title')} width={MODAL_WIDTH}>
      <div className={styles.content}>
        <p className={styles.about}>{t('computers.about')}</p>
        <LinkRequests />
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
        <ComputersBoard />
        <div className={styles.link}>
          <NearbyComputers />
          <div>
            <Disclosure label={t('computers.byLink')}>
              <PasteLinkForm />
            </Disclosure>
          </div>
        </div>
        <WorkHereSettings />
      </div>
    </Modal>
  )
}
