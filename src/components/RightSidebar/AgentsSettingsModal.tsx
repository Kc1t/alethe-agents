import { useId, useState } from 'react'

import { useT } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'
import { Modal } from '../modals/Modal'
import {
  ORCHESTRATION_SECTIONS,
  type OrchestrationSectionId,
} from '../modals/preferences/orchestration/orchestration.constants'
import { OrchestrationSectionBody } from '../modals/preferences/orchestration/OrchestrationSectionBody'
import { Tab, TabList } from '../ui/Tabs'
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
      <TabList className={styles.tabs}>
        {ORCHESTRATION_SECTIONS.map((section) => {
          const Icon = section.icon
          const selected = tab === section.id
          return (
            <Tab
              key={section.id}
              type="button"
              id={`${baseId}-tab-${section.id}`}
              aria-controls={`${baseId}-panel-${section.id}`}
              data-autofocus={selected ? '' : undefined}
              selected={selected}
              onClick={() => setTab(section.id)}
            >
              <Icon size={14} />
              {t(section.title)}
            </Tab>
          )
        })}
      </TabList>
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
