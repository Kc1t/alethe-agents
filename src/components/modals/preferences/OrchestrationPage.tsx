import { useT } from '../../../lib/i18n'
import { ORCHESTRATION_SECTIONS } from './orchestration/orchestration.constants'
import { OrchestrationSectionBody } from './orchestration/OrchestrationSectionBody'
import { SettingsSection } from './primitives'

type Props = {
  onOpenPlaybooks?: () => void
}

export function OrchestrationPage({ onOpenPlaybooks }: Props = {}) {
  const t = useT()
  return (
    <>
      {ORCHESTRATION_SECTIONS.map((section) => (
        <SettingsSection
          key={section.id}
          id={section.settingId}
          title={t(section.title)}
          description={t(section.description)}
        >
          <OrchestrationSectionBody id={section.id} onOpenPlaybooks={onOpenPlaybooks} />
        </SettingsSection>
      ))}
    </>
  )
}
