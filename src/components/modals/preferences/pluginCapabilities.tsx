import { useT } from '../../../lib/i18n'
import { CAPABILITY_KEYS } from './pluginCapabilityKeys'
import styles from './PluginsPage.module.css'

export function CapabilityList({ capabilities }: { capabilities: readonly string[] }) {
  const t = useT()
  if (capabilities.length === 0) {
    return <p className={styles.emptyNote}>{t('prefs.pluginsCapabilitiesNone')}</p>
  }
  return (
    <ul className={styles.capabilityList}>
      {capabilities.map((capability) => {
        const key = CAPABILITY_KEYS[capability]
        return (
          <li key={capability}>
            {key ? t(key) : <code className={styles.capabilityRaw}>{capability}</code>}
          </li>
        )
      })}
    </ul>
  )
}
