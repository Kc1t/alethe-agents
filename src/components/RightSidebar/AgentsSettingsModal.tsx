import { useId, useState } from 'react'

import { useT } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'
import controls from '../modals/controls.module.css'
import { Modal } from '../modals/Modal'
import {
  ORCHESTRATION_SECTIONS,
  type OrchestrationSectionId,
} from '../modals/preferences/orchestration/orchestration.constants'
import { OrchestrationSectionBody } from '../modals/preferences/orchestration/OrchestrationSectionBody'
import styles from './AgentsSettingsModal.module.css'

type Props = {
  open: boolean
  onClose: () => void
}

export function AgentsSettingsModal({ open, onClose }: Props) {
  const t = useT()
  const openModal = useUiStore((s) => s.openModal_)
  const [tab, setTab] = useState<OrchestrationSectionId>('workers')
  const baseId = useId()

  const openPlaybooks = () => {
    onClose()
    openModal('preferences', { category: 'playbooks' })
  }

  return (
    <Modal open={open} onClose={onClose} title={t('agentsPanel.settings')} width={720}>
      <div className={`${controls.tabRow} ${styles.tabs}`} role="tablist">
        {ORCHESTRATION_SECTIONS.map((section) => {
          const Icon = section.icon
          const selected = tab === section.id
          return (
            <button
              key={section.id}
              type="button"
              role="tab"
              id={`${baseId}-tab-${section.id}`}
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${section.id}`}
              data-autofocus={selected ? '' : undefined}
              className={`${controls.tabBtn} ${selected ? controls.tabBtnActive : ''}`}
              onClick={() => setTab(section.id)}
            >
              <Icon size={14} />
              {t(section.title)}
            </button>
          )
        })}
      </div>
      {ORCHESTRATION_SECTIONS.map((section) => (
        <div
          key={section.id}
          role="tabpanel"
          id={`${baseId}-panel-${section.id}`}
          aria-labelledby={`${baseId}-tab-${section.id}`}
          className={styles.panel}
          hidden={tab !== section.id}
        >
          <p className={styles.intro}>{t(section.description)}</p>
          <OrchestrationSectionBody id={section.id} onOpenPlaybooks={openPlaybooks} />
        </div>
      ))}
    </Modal>
  )
}
