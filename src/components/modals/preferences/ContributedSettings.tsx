import { settingsContributions, useContributions } from '../../../lib/plugins'
import type { SettingsCategory } from '../../../lib/plugins/types'
import { PluginBoundary } from '../../PluginBoundary'
import { SettingsSection } from './primitives'

// Settings sections contributed by active plugins, in registration order.
export function ContributedSettings({
  category = 'integrations',
}: {
  category?: SettingsCategory
}) {
  const sections = useContributions(settingsContributions).filter(
    (section) => (section.category ?? 'integrations') === category,
  )
  return (
    <>
      {sections.map(({ id, title, description, component: Body }) => (
        <SettingsSection key={id} id={id} title={title()} description={description?.() ?? ''}>
          <PluginBoundary pluginId={settingsContributions.ownerOf(id)} surface={`settings:${id}`}>
            <Body />
          </PluginBoundary>
        </SettingsSection>
      ))}
    </>
  )
}
