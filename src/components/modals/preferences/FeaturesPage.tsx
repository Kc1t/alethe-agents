import { useT } from '../../../lib/i18n'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { Button } from '../../ui/Button'
import { FeaturesStep } from '../onboarding/FeaturesStep'

export function FeaturesPage() {
  const t = useT()
  const mcpEnabled = useProjectsStore((state) => state.preferences.enabledFeatures.mcp)

  return (
    <div id="optional-features" data-setting-id="optional-features">
      <FeaturesStep
        expandSecondaryByDefault
        showPlaywrightAdvanced
        onAiMemorySettings={() =>
          useUiStore.getState().openModal_('preferences', { category: 'aiMemory' })
        }
      />
      {mcpEnabled ? (
        <Button
          variant="link"
          type="button"
          onClick={() => useUiStore.getState().openModal_('mcpIntro')}
        >
          {t('mcp.runSetup')}
        </Button>
      ) : null}
    </div>
  )
}
