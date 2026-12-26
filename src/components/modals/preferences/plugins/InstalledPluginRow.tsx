import { ChevronDown, CircleAlert } from 'lucide-react'

import { useT } from '../../../../lib/i18n'
import type { PluginRuntimeEntry } from '../../../../lib/plugins'
import { Button } from '../../../ui/Button'
import { Switch } from '../../../ui/Switch'
import { CapabilityList } from '../pluginCapabilities'
import styles from './InstalledPluginRow.module.css'

type Props = {
  entry: PluginRuntimeEntry
  expanded: boolean
  onExpand: () => void
  onToggle: (next: boolean) => void
  onUninstall: () => void
}

export function InstalledPluginRow({ entry, expanded, onExpand, onToggle, onUninstall }: Props) {
  const t = useT()
  const { manifest } = entry
  const bundled = entry.source === 'bundled'
  return (
    <div className={styles.row}>
      <div className={styles.head}>
        <div className={styles.identity}>
          <div className={styles.titleLine}>
            <span className={styles.name}>{manifest.name}</span>
            <span className={styles.version}>{manifest.version}</span>
            <span className={`${styles.badge} ${bundled ? styles.badgeBundled : ''}`}>
              {bundled ? t('market.sourceBundled') : t('market.sourceLocal')}
            </span>
          </div>
          {manifest.description ? (
            <p className={styles.description}>{manifest.description}</p>
          ) : null}
          {entry.error ? (
            <div className={styles.error}>
              <CircleAlert size={13} />
              <span>{t('prefs.pluginsActivationError', { error: entry.error })}</span>
            </div>
          ) : null}
        </div>
        <div className={styles.controls}>
          <span className={styles.state}>
            {entry.enabled ? t('market.stateEnabled') : t('market.stateDisabled')}
          </span>
          <Switch
            checked={entry.enabled}
            label={t('prefs.pluginsToggleLabel', { name: manifest.name })}
            onChange={onToggle}
          />
          {bundled ? null : (
            <Button variant="danger-quiet" size="sm" type="button" onClick={onUninstall}>
              {t('prefs.pluginsUninstall')}
            </Button>
          )}
        </div>
      </div>
      <div className={styles.capabilities}>
        <button
          type="button"
          className={styles.capabilitiesToggle}
          aria-expanded={expanded}
          onClick={onExpand}
        >
          <ChevronDown size={12} />
          {t('market.detailCapabilities')}
          <span className={styles.count}>{manifest.capabilities.length}</span>
        </button>
        {expanded ? <CapabilityList capabilities={manifest.capabilities} /> : null}
      </div>
    </div>
  )
}
