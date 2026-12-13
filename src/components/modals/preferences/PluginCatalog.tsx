import { CloudOff, Download, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { useT } from '../../../lib/i18n'
import {
  mergePluginMarket,
  type PluginMarketSort,
  type PluginMarketSource,
  type PluginMarketStatus,
  searchPluginMarket,
} from '../../../lib/pluginMarket'
import { PLUGIN_API_VERSION, refreshLocalPlugins, usePlugins } from '../../../lib/plugins'
import {
  type CatalogPlugin,
  pluginCatalog,
  pluginCatalogOpen,
  pluginInstallFromCatalog,
} from '../../../lib/tauri'
import { useUiStore } from '../../../stores/uiStore'
import { PluginDetailsModal } from '../../PluginsSidebar/PluginDetailsModal'
import { PluginMarketFilters } from '../../PluginsSidebar/PluginMarketFilters'
import controls from '../controls.module.css'
import { CapabilityList } from './pluginCapabilities'
import styles from './PluginCatalog.module.css'
import pluginsPageStyles from './PluginsPage.module.css'
import { SettingsSection } from './primitives'

export function PluginCatalog() {
  const t = useT()
  const pushToast = useUiStore((state) => state.pushToast)
  const installed = usePlugins()
  const [entries, setEntries] = useState<CatalogPlugin[] | null>(null)
  const [stale, setStale] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [installing, setInstalling] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<PluginMarketStatus>('all')
  const [source, setSource] = useState<PluginMarketSource>('all')
  const [sort, setSort] = useState<PluginMarketSort>('relevance')
  const [selected, setSelected] = useState<CatalogPlugin | null>(null)
  const installedById = useMemo(
    () => new Map(installed.map((entry) => [entry.manifest.id, entry])),
    [installed],
  )
  const filtered = useMemo(() => {
    const catalogIds = new Set((entries ?? []).map((entry) => entry.id))
    const rows = mergePluginMarket(installed, entries ?? []).filter((row) => catalogIds.has(row.id))
    const byId = new Map((entries ?? []).map((entry) => [entry.id, entry]))
    return searchPluginMarket(rows, query, status, source, sort).map((row) => byId.get(row.id)!)
  }, [entries, installed, query, status, source, sort])

  const load = useCallback(async (refresh: boolean) => {
    setLoading(true)
    try {
      const snapshot = await pluginCatalog(PLUGIN_API_VERSION, refresh)
      setEntries(snapshot.plugins)
      setStale(snapshot.stale)
      setError(null)
    } catch (cause) {
      setEntries([])
      setError(String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(false)
  }, [load])

  const open = async (plugin: CatalogPlugin) => {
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

  return (
    <SettingsSection
      id="plugins-catalog"
      title={t('prefs.pluginsCatalogTitle')}
      description={t('prefs.pluginsCatalogDesc')}
    >
      <div className={styles.catalogHead}>
        <button
          type="button"
          className={`${controls.btn} ${controls.btnSm}`}
          disabled={loading}
          onClick={() => void load(true)}
        >
          <RefreshCw size={13} />
          {t('prefs.pluginsCatalogRefresh')}
        </button>
        {stale ? (
          <span className={styles.catalogStale}>
            <CloudOff size={13} />
            {t('prefs.pluginsCatalogStale')}
          </span>
        ) : null}
      </div>

      <PluginMarketFilters
        query={query}
        setQuery={setQuery}
        status={status}
        setStatus={setStatus}
        source={source}
        setSource={setSource}
        sort={sort}
        setSort={setSort}
        count={filtered.length}
        total={entries?.length ?? 0}
      />

      {error ? (
        <div className={pluginsPageStyles.emptyNote}>{t('prefs.pluginsCatalogError')}</div>
      ) : entries === null ? (
        <div className={pluginsPageStyles.emptyNote}>{t('prefs.pluginsCatalogLoading')}</div>
      ) : entries.length === 0 ? (
        <div className={pluginsPageStyles.emptyNote}>{t('prefs.pluginsCatalogEmpty')}</div>
      ) : filtered.length === 0 ? (
        <div className={pluginsPageStyles.emptyNote}>{t('pluginsTab.empty')}</div>
      ) : (
        <div className={pluginsPageStyles.list}>
          {filtered.map((plugin) => {
            const local = installedById.get(plugin.id)
            const alreadyInstalled = local !== undefined
            const outdated =
              local !== undefined &&
              plugin.version !== '' &&
              local.manifest.version !== plugin.version
            const busy = installing === plugin.id
            return (
              <div key={plugin.id} className={pluginsPageStyles.row}>
                <div className={pluginsPageStyles.rowHead}>
                  <div className={pluginsPageStyles.identity}>
                    <div className={pluginsPageStyles.titleLine}>
                      <button
                        type="button"
                        className={pluginsPageStyles.profileLink}
                        onClick={() => setSelected(plugin)}
                      >
                        {plugin.name}
                      </button>
                      {plugin.version ? (
                        <span className={pluginsPageStyles.version}>
                          {t('prefs.pluginsVersion', { version: plugin.version })}
                        </span>
                      ) : null}
                      {outdated ? (
                        <span className={pluginsPageStyles.badge}>
                          {t('prefs.pluginsCatalogUpdateAvailable', {
                            version: local.manifest.version,
                          })}
                        </span>
                      ) : alreadyInstalled ? (
                        <span className={pluginsPageStyles.badge}>
                          {t('prefs.pluginsCatalogInstalled')}
                        </span>
                      ) : null}
                    </div>
                    {plugin.description ? (
                      <p className={pluginsPageStyles.description}>{plugin.description}</p>
                    ) : null}
                    {plugin.author ? (
                      <p className={pluginsPageStyles.description}>
                        {t('prefs.pluginsCatalogBy', { author: plugin.author })}
                      </p>
                    ) : null}
                    {plugin.package ? (
                      <p className={styles.catalogPinned}>
                        <ShieldCheck size={13} />
                        {t('prefs.pluginsCatalogPinned')}
                      </p>
                    ) : null}
                  </div>
                  <div className={pluginsPageStyles.catalogActions}>
                    {plugin.package ? (
                      <button
                        type="button"
                        className={`${controls.btn} ${controls.btnSm}`}
                        disabled={busy || installing !== null}
                        onClick={() => void install(plugin)}
                      >
                        <Download size={13} />
                        {busy
                          ? t('prefs.pluginsCatalogInstalling')
                          : outdated
                            ? t('prefs.pluginsCatalogUpdate')
                            : alreadyInstalled
                              ? t('prefs.pluginsCatalogReinstall')
                              : t('prefs.pluginsCatalogInstall')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={`${controls.btn} ${controls.btnSm}`}
                        onClick={() => void open(plugin)}
                      >
                        <Download size={13} />
                        {t('prefs.pluginsCatalogGet')}
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.catalogSource}
                      onClick={() => void open(plugin)}
                    >
                      <ExternalLink size={12} />
                      {t('prefs.pluginsCatalogSource')}
                    </button>
                  </div>
                </div>
                <CapabilityList capabilities={plugin.capabilities} />
              </div>
            )
          })}
        </div>
      )}

      <p className={pluginsPageStyles.importHint}>{t('prefs.pluginsCatalogHint')}</p>
      {selected ? (
        <PluginDetailsModal
          pluginId={selected.id}
          name={selected.name}
          nested
          onClose={() => setSelected(null)}
        />
      ) : null}
    </SettingsSection>
  )
}
