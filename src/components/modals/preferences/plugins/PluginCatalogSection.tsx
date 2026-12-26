import { Download, ExternalLink, RefreshCw, Search } from 'lucide-react'
import { useMemo, useState } from 'react'

import { useT } from '../../../../lib/i18n'
import { PLUGIN_API_VERSION, refreshLocalPlugins, usePlugins } from '../../../../lib/plugins'
import { mergePluginMarket, searchPluginMarket } from '../../../../lib/plugins/pluginMarket'
import {
  type CatalogPlugin,
  pluginCatalogOpen,
  pluginInstallFromCatalog,
} from '../../../../lib/tauri'
import { useUiStore } from '../../../../stores/uiStore'
import { useCatalog } from '../../../PluginsSidebar/useCatalog'
import { Button } from '../../../ui/Button'
import { Switch } from '../../../ui/Switch'
import { SettingsSection } from '../primitives'
import styles from './PluginCatalogSection.module.css'

export function PluginCatalogSection() {
  const t = useT()
  const pushToast = useUiStore((state) => state.pushToast)
  const openModal = useUiStore((state) => state.openModal_)
  const installed = usePlugins()
  const { entries, loading, stale, failed, reload } = useCatalog()
  const [query, setQuery] = useState('')
  const [installedOnly, setInstalledOnly] = useState(false)
  const [installing, setInstalling] = useState<string | null>(null)

  const byId = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries])
  const rows = useMemo(() => {
    const listed = mergePluginMarket(installed, entries).filter((row) => byId.has(row.id))
    return searchPluginMarket(listed, query, installedOnly ? 'installed' : 'all', 'all', 'name')
  }, [installed, entries, byId, query, installedOnly])

  const openMarketplace = (pluginId?: string) =>
    openModal('pluginMarketplace', pluginId ? { pluginId } : undefined)

  const openSource = async (plugin: CatalogPlugin) => {
    try {
      await pluginCatalogOpen(PLUGIN_API_VERSION, plugin.downloadUrl)
    } catch (cause) {
      pushToast({ title: t('prefs.pluginsCatalogOpenError'), body: String(cause) })
    }
  }

  const install = async (plugin: CatalogPlugin) => {
    setInstalling(plugin.id)
    try {
      await pluginInstallFromCatalog(PLUGIN_API_VERSION, plugin.id)
      await refreshLocalPlugins()
      pushToast({
        title: t('prefs.pluginsCatalogInstallDone', { name: plugin.name }),
        body: t('prefs.pluginsCatalogInstallDoneBody'),
      })
    } catch (cause) {
      pushToast({ title: t('prefs.pluginsCatalogInstallError'), body: String(cause) })
    } finally {
      setInstalling(null)
    }
  }

  const note = failed
    ? t('market.error')
    : loading && rows.length === 0
      ? t('market.loading')
      : rows.length === 0
        ? t('market.emptySearch')
        : null

  return (
    <SettingsSection
      id="plugins-catalog"
      title={t('prefs.pluginsCatalogTitle')}
      description={t('prefs.pluginsCatalogDesc')}
    >
      <div className={styles.head}>
        <Button size="sm" type="button" disabled={loading} onClick={() => void reload(true)}>
          <RefreshCw size={13} />
          {t('prefs.pluginsCatalogRefresh')}
        </Button>
        {stale ? <span className={styles.stale}>{t('prefs.pluginsCatalogStale')}</span> : null}
      </div>

      <div className={styles.controls}>
        <label className={styles.search}>
          <Search size={12} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('market.search')}
            aria-label={t('market.search')}
            spellCheck={false}
          />
        </label>
        <span className={styles.installedOnly}>
          {t('market.installed')}
          <Switch
            checked={installedOnly}
            label={t('market.installed')}
            onChange={setInstalledOnly}
          />
        </span>
        <Button size="sm" type="button" onClick={() => openMarketplace()}>
          {t('market.allFilters')}
        </Button>
      </div>

      {note ? <p className={styles.note}>{note}</p> : null}

      <div className={styles.list}>
        {rows.map((row) => {
          const plugin = byId.get(row.id)
          if (!plugin) return null
          const busy = installing === row.id
          return (
            <div key={row.id} className={styles.card}>
              <div className={styles.cardHead}>
                <div className={styles.identity}>
                  <div className={styles.titleLine}>
                    <button
                      type="button"
                      className={styles.name}
                      onClick={() => openMarketplace(row.id)}
                    >
                      {row.name}
                    </button>
                    {row.version ? <span className={styles.version}>{row.version}</span> : null}
                    {row.installed ? (
                      <span className={styles.installedMark}>{t('market.installedMark')}</span>
                    ) : null}
                  </div>
                  {row.description ? <p className={styles.text}>{row.description}</p> : null}
                  {row.author ? <p className={styles.text}>{row.author}</p> : null}
                </div>
                <div className={styles.actions}>
                  {plugin.package ? (
                    <Button
                      size="sm"
                      type="button"
                      disabled={installing !== null}
                      onClick={() => void install(plugin)}
                    >
                      <Download size={13} />
                      {busy
                        ? t('prefs.pluginsCatalogInstalling')
                        : row.outdated
                          ? t('prefs.pluginsCatalogUpdate')
                          : row.installed
                            ? t('prefs.pluginsCatalogReinstall')
                            : t('prefs.pluginsCatalogInstall')}
                    </Button>
                  ) : (
                    <Button size="sm" type="button" onClick={() => void openSource(plugin)}>
                      <Download size={13} />
                      {t('prefs.pluginsCatalogGet')}
                    </Button>
                  )}
                  <button
                    type="button"
                    className={styles.source}
                    onClick={() => void openSource(plugin)}
                  >
                    <ExternalLink size={11} />
                    {t('prefs.pluginsCatalogSource')}
                  </button>
                </div>
              </div>
              {row.capabilities.length > 0 ? (
                <ul className={styles.capabilities}>
                  {row.capabilities.map((capability) => (
                    <li key={capability}>{capability}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          )
        })}
      </div>
    </SettingsSection>
  )
}
