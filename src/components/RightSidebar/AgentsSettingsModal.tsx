import { useT } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'
import { Modal } from '../modals/Modal'
import { OrchestrationPage } from '../modals/preferences/OrchestrationPage'

type Props = {
  open: boolean
  onClose: () => void
}

export function AgentsSettingsModal({ open, onClose }: Props) {
  const t = useT()
  const openModal = useUiStore((s) => s.openModal_)

  const openPlaybooks = () => {
    onClose()
    openModal('preferences', { category: 'playbooks' })
  }

  return (
    <Modal open={open} onClose={onClose} title={t('agentsPanel.settings')} width={760}>
      <OrchestrationPage onOpenPlaybooks={openPlaybooks} />
    </Modal>
  )
}
