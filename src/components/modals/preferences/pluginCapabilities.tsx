import { useT } from '../../../lib/i18n'
import styles from './pluginCapabilities.module.css'
import { CAPABILITY_KEYS } from './pluginCapabilityKeys'
import pluginsPageStyles from './PluginsPage.module.css'

export function CapabilityList({ capabilities }: { capabilities: readonly string[] }) {
  const t = useT()
  if (capabilities.length === 0) {
    return <p className={pluginsPageStyles.emptyNote}>{t('prefs.pluginsCapabilitiesNone')}</p>
  }
  return (
    <ul className={styles.capabilityList}>
      {capabilities.map((capability) => {
        const key = CAPABILITY_KEYS[capability]
        return (
          <li key={capability}>
            {key ? t(key) : <code className={pluginsPageStyles.capabilityRaw}>{capability}</code>}
          </li>
        )
      })}
    </ul>
  )
}
