import { useT } from '../../../lib/i18n'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import controls from '../controls.module.css'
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
        <button
          type="button"
          className={controls.btnLink}
          onClick={() => useUiStore.getState().openModal_('mcpIntro')}
        >
          {t('mcp.runSetup')}
        </button>
      ) : null}
    </div>
  )
}
