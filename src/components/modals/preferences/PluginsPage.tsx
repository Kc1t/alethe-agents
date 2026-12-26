import { ShieldAlert } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { useT } from '../../../lib/i18n'
import type { PluginRuntimeEntry } from '../../../lib/plugins'
import {
  refreshLocalPlugins,
  requiresTrustConfirmation,
  setPluginEnabled,
  usePlugins,
} from '../../../lib/plugins'
import { pluginUninstall } from '../../../lib/tauri'
import { useUiStore } from '../../../stores/uiStore'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { CapabilityList } from './pluginCapabilities'
import { InstalledPluginRow } from './plugins/InstalledPluginRow'
import { PluginCatalogSection } from './plugins/PluginCatalogSection'
import { PluginInstallSection } from './plugins/PluginInstallSection'
import styles from './PluginsPage.module.css'
import { SettingsSection } from './primitives'

export function PluginsPage() {
  const t = useT()
  const pushToast = useUiStore((state) => state.pushToast)
  const openModal = useUiStore((state) => state.openModal_)
  const plugins = usePlugins()

  const [expanded, setExpanded] = useState<readonly string[]>([])
  const [trustTarget, setTrustTarget] = useState<PluginRuntimeEntry | null>(null)
  const [uninstallTarget, setUninstallTarget] = useState<PluginRuntimeEntry | null>(null)

  useEffect(() => {
    void refreshLocalPlugins()
  }, [])

  const ordered = useMemo(
    () =>
      [...plugins].sort((a, b) => {
        if (a.source !== b.source) return a.source === 'bundled' ? -1 : 1
        return a.manifest.name.localeCompare(b.manifest.name)
      }),
    [plugins],
  )

  const toggleExpanded = useCallback((id: string) => {
    setExpanded((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    )
  }, [])

  const handleToggle = (entry: PluginRuntimeEntry, next: boolean) => {
    if (requiresTrustConfirmation(entry.source, next)) {
      setTrustTarget(entry)
      return
    }
    void setPluginEnabled(entry.manifest.id, next)
  }

  const confirmTrust = () => {
    if (!trustTarget) return
    void setPluginEnabled(trustTarget.manifest.id, true)
    setTrustTarget(null)
  }

  const confirmUninstall = async () => {
    if (!uninstallTarget) return
    const { id } = uninstallTarget.manifest
    setUninstallTarget(null)
    try {
      await pluginUninstall(id)
      await refreshLocalPlugins()
      pushToast({ title: t('prefs.pluginsUninstallSuccess'), body: '' })
    } catch (error) {
      pushToast({ title: t('prefs.pluginsUninstallError', { error: String(error) }), body: '' })
    }
  }

  return (
    <>
      <SettingsSection
        id="plugins-installed"
        title={t('prefs.pluginsInstalledTitle')}
        description={t('prefs.pluginsInstalledDesc')}
      >
        {ordered.length === 0 ? (
          <div className={styles.emptyNote}>{t('prefs.pluginsEmpty')}</div>
        ) : (
          <div className={styles.list}>
            {ordered.map((entry) => (
              <InstalledPluginRow
                key={entry.manifest.id}
                entry={entry}
                expanded={expanded.includes(entry.manifest.id)}
                onExpand={() => toggleExpanded(entry.manifest.id)}
                onToggle={(next) => handleToggle(entry, next)}
                onUninstall={() => setUninstallTarget(entry)}
              />
            ))}
          </div>
        )}
      </SettingsSection>

      <SettingsSection
        id="plugins-marketplace"
        title={t('market.title')}
        description={t('prefs.pluginsMarketplaceDesc')}
      >
        <div>
          <Button size="sm" type="button" onClick={() => openModal('pluginMarketplace')}>
            {t('prefs.pluginsMarketplaceOpen')}
          </Button>
        </div>
      </SettingsSection>

      <PluginCatalogSection />

      <PluginInstallSection />

      <Modal
        open={trustTarget !== null}
        onClose={() => setTrustTarget(null)}
        nested
        width={480}
        title={t('prefs.pluginsTrustTitle', { name: trustTarget?.manifest.name ?? '' })}
        footer={
          <>
            <Button type="button" onClick={() => setTrustTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" type="button" onClick={confirmTrust}>
              {t('prefs.pluginsTrustConfirm')}
            </Button>
          </>
        }
      >
        <div className={styles.trustWarning}>
          <ShieldAlert size={15} />
          <span>{t('prefs.pluginsTrustBody')}</span>
        </div>
        <p className={styles.trustCapabilitiesLabel}>{t('prefs.pluginsTrustCapabilities')}</p>
        <CapabilityList capabilities={trustTarget?.manifest.capabilities ?? []} />
      </Modal>

      <Modal
        open={uninstallTarget !== null}
        onClose={() => setUninstallTarget(null)}
        nested
        width={440}
        title={t('prefs.pluginsUninstallTitle', { name: uninstallTarget?.manifest.name ?? '' })}
        footer={
          <>
            <Button type="button" onClick={() => setUninstallTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" type="button" onClick={() => void confirmUninstall()}>
              {t('prefs.pluginsUninstallConfirm')}
            </Button>
          </>
        }
      >
        <p className={styles.trustBody}>{t('prefs.pluginsUninstallBody')}</p>
      </Modal>
    </>
  )
}
