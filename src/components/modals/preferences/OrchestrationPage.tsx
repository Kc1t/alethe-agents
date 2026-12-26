import { Eye } from 'lucide-react'
import { useState } from 'react'

import { useT } from '../../../lib/i18n'
import { Tab, TabList } from '../../ui/Tabs'
import {
  ORCHESTRATION_PREVIEW_SETTING_ID,
  ORCHESTRATION_SECTIONS,
  orchestrationTabFor,
  type OrchestrationTabId,
} from './orchestration/orchestration.constants'
import { OrchestrationPreview } from './orchestration/OrchestrationPreview'
import { OrchestrationSectionBody } from './orchestration/OrchestrationSectionBody'
import styles from './OrchestrationPage.module.css'

type Props = {
  onOpenPlaybooks?: (playbook?: string) => void
  settingTarget?: string | null
}

export function OrchestrationPage({ onOpenPlaybooks, settingTarget = null }: Props = {}) {
  const t = useT()
  const [tab, setTab] = useState<OrchestrationTabId>(
    () => orchestrationTabFor(settingTarget) ?? 'strategy',
  )
  const [seenTarget, setSeenTarget] = useState(settingTarget)
  if (settingTarget !== seenTarget) {
    setSeenTarget(settingTarget)
    const wanted = orchestrationTabFor(settingTarget)
    if (wanted) setTab(wanted)
  }
  const section = ORCHESTRATION_SECTIONS.find((entry) => entry.id === tab)

  return (
    <div className={styles.page}>
      <TabList aria-label={t('prefs.categoryOrchestration')} className={styles.tabs}>
        {ORCHESTRATION_SECTIONS.map((entry) => (
          <Tab key={entry.id} selected={tab === entry.id} onClick={() => setTab(entry.id)}>
            <entry.icon size={14} aria-hidden />
            {t(entry.tab)}
          </Tab>
        ))}
        <span className={styles.divider} aria-hidden />
        <Tab selected={tab === 'preview'} onClick={() => setTab('preview')}>
          <Eye size={14} aria-hidden />
          {t('prefs.orchestrationTab.preview')}
        </Tab>
      </TabList>
      {section ? (
        <div
          role="tabpanel"
          aria-label={t(section.title)}
          className={styles.panel}
          data-setting-id={section.settingId}
          tabIndex={-1}
        >
          <p className={styles.description}>{t(section.description)}</p>
          <OrchestrationSectionBody id={section.id} onOpenPlaybooks={onOpenPlaybooks} />
        </div>
      ) : (
        <div
          role="tabpanel"
          aria-label={t('prefs.orchestrationTab.preview')}
          className={styles.panel}
          data-setting-id={ORCHESTRATION_PREVIEW_SETTING_ID}
          tabIndex={-1}
        >
          <OrchestrationPreview onOpenTab={setTab} onOpenPlaybook={onOpenPlaybooks} />
        </div>
      )}
    </div>
  )
}
