import { Modal } from '../../components/modals/Modal'
import { useT } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'
import { ESCRITORIO_MODAL_ID } from './manifest'
import styles from './OfficeModal.module.css'
import { OfficeView } from './OfficeView'
import type { OfficeSource } from './source'

/** The office opens as a large modal: the only full-size surface the plugin API offers. */
export function createOfficeModal(source: OfficeSource) {
  return function OfficeModal() {
    const t = useT()
    const open = useUiStore((state) => state.openModal === ESCRITORIO_MODAL_ID)
    const closeModal = useUiStore((state) => state.closeModal)
    return (
      <Modal
        open={open}
        onClose={closeModal}
        title={t('escritorio.title')}
        width={1440}
        className={styles.modal}
      >
        {open ? <OfficeView source={source} onOpened={closeModal} /> : null}
      </Modal>
    )
  }
}
