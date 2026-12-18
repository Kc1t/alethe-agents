import { useT } from '../../../lib/i18n'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { Button } from '../../ui/Button'
import { FieldHint } from '../../ui/Field'
import { AiMemoryPanel } from './AiMemoryPanel'
import { SettingsSection } from './primitives'

export function AiMemoryPage() {
  const t = useT()
  const enabled = useProjectsStore((state) => state.preferences.enabledFeatures.aiMemory)
  const openModal = useUiStore((state) => state.openModal_)

  return (
    <SettingsSection
      id="ai-memory-service"
      title={t('prefs.aiMemoryServiceTitle')}
      description={t('prefs.aiMemoryServiceDesc')}
    >
      {!enabled ? (
        <FieldHint as="p">
          {t('prefs.aiMemoryDisabled')}{' '}
          <Button
            variant="link"
            type="button"
            onClick={() =>
              openModal('preferences', { category: 'features', target: 'feature-aiMemory' })
            }
          >
            {t('prefs.aiMemoryEnableInFeatures')}
          </Button>
        </FieldHint>
      ) : null}
      <AiMemoryPanel />
    </SettingsSection>
  )
}
