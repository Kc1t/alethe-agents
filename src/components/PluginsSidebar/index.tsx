import { Check, CloudOff, ListFilter, RefreshCw, Search } from 'lucide-react'
import type { ReactElement } from 'react'
import { useMemo, useRef, useState } from 'react'

import { useOnClickOutside } from '../../hooks/useOnClickOutside'
import { useOnEscape } from '../../hooks/useOnEscape'
import { useT } from '../../lib/i18n'
import { setPluginEnabled, usePlugins } from '../../lib/plugins'
import {
  mergePluginMarket,
  type PluginMarketRow,
  type PluginMarketStatus,
  searchPluginMarket,
} from '../../lib/plugins/pluginMarket'
import { useUiStore } from '../../stores/uiStore'
import { useCatalogInstall } from '../modals/plugins/useCatalogInstall'
import { Button } from '../ui/Button'
import { EmptyPreview, GhostLine } from '../ui/EmptyPreview'
import { Switch } from '../ui/Switch'
import styles from './PluginsSidebar.module.css'
import { useCatalog } from './useCatalog'

const GHOST_PLUGINS = ['58%', '44%', '66%']

function GhostPlugins(): ReactElement {
  return (
    <div className={styles.ghostPlugins}>
      {GHOST_PLUGINS.map((width) => (
        <div key={width} className={styles.ghostPlugin}>
          <div className={styles.ghostPluginLines}>
            <GhostLine width={width} />
            <GhostLine width="82%" />
          </div>
          <span className={styles.ghostSwitch} />
        </div>
      ))}
    </div>
  )
}

type Page = 'installed' | 'explore'

const INSTALLED_FILTERS = ['installed', 'enabled', 'disabled', 'updates'] as const
type InstalledFilter = (typeof INSTALLED_FILTERS)[number]

const FILTER_LABEL: Record<InstalledFilter, Parameters<ReturnType<typeof useT>>[0]> = {
  installed: 'pluginsTab.status.all',
  enabled: 'pluginsTab.status.enabled',
  disabled: 'pluginsTab.status.disabled',
  updates: 'pluginsTab.status.updates',
}

function FilterMenu({
  value,
  onChange,
}: {
  value: InstalledFilter
  onChange: (value: InstalledFilter) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)
  useOnClickOutside(ref, () => setOpen(false), open)
  useOnEscape(() => setOpen(false), open)
  return (
    <div ref={ref} className={styles.filter}>
      <button
        type="button"
        className={`${styles.iconButton} ${value !== 'installed' ? styles.iconButtonOn : ''}`}
        aria-expanded={open}
        aria-label={t('pluginsTab.filterStatus')}
        title={t('pluginsTab.filterStatus')}
        onClick={() => setOpen((shown) => !shown)}
      >
        <ListFilter size={14} />
      </button>
      {open ? (
        <div className={styles.menu} role="menu">
          {INSTALLED_FILTERS.map((option) => (
            <button
              key={option}
              type="button"
              role="menuitemradio"
              aria-checked={value === option}
              className={styles.menuItem}
              onClick={() => {
                onChange(option)
                setOpen(false)
              }}
            >
              <span className={styles.menuCheck}>
                {value === option ? <Check size={12} /> : null}
              </span>
              {t(FILTER_LABEL[option])}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function PluginRow({
  row,
  installing,
  onOpen,
  onToggle,
  onInstall,
}: {
  row: PluginMarketRow
  installing: boolean
  onOpen: () => void
  onToggle: (() => void) | null
  /** Null when Alethe cannot install it, or it is already here. */
  onInstall: (() => void) | null
}) {
  const t = useT()
  return (
    <div className={styles.row}>
      <button type="button" className={styles.rowMain} onClick={onOpen} title={row.description}>
        <span className={styles.rowTop}>
          <span className={`${styles.name} ${onToggle && !row.enabled ? styles.nameOff : ''}`}>
            {row.name}
          </span>
          {row.version ? <span className={styles.version}>{row.version}</span> : null}
          {row.outdated ? (
            <span className={styles.update}>{t('pluginsTab.status.updates')}</span>
          ) : null}
        </span>
        {row.problem ? (
          <span className={styles.problem} title={row.problem}>
            {t('pluginsTab.problem', { reason: row.problem })}
          </span>
        ) : row.description ? (
          <span className={styles.description}>{row.description}</span>
        ) : null}
      </button>
      {onToggle ? (
        <Switch
          checked={row.enabled}
          label={t('prefs.pluginsToggleLabel', { name: row.name })}
          onChange={onToggle}
        />
      ) : null}
      {onInstall ? (
        <Button
          size="sm"
          type="button"
          disabled={installing}
          aria-label={installing ? undefined : t('market.installLabel', { name: row.name })}
          onClick={onInstall}
        >
          {t(installing ? 'market.installing' : 'market.install')}
        </Button>
      ) : null}
    </div>
  )
}

export function PluginsSidebar() {
  const t = useT()
  const openModal = useUiStore((state) => state.openModal_)
  const installed = usePlugins()
  const { entries, loading, stale, failed, reload } = useCatalog()
  const { installing, install, dialog } = useCatalogInstall()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState<Page>('installed')
  const [filter, setFilter] = useState<InstalledFilter>('installed')
  const allRows = useMemo(() => mergePluginMarket(installed, entries), [installed, entries])
  const installable = useMemo(
    () => new Set(entries.filter((entry) => entry.package).map((entry) => entry.id)),
    [entries],
  )
  const installedCount = allRows.filter((row) => row.installed).length
  const status: PluginMarketStatus = page === 'explore' ? 'available' : filter
  const rows = useMemo(
    () => searchPluginMarket(allRows, query, status, 'all', query ? 'relevance' : 'name'),
    [allRows, query, status],
  )
  const explore = page === 'explore'
  const catalogDown = explore && failed && entries.length === 0

  const openMarketplace = (pluginId?: string) =>
    openModal('pluginMarketplace', pluginId ? { pluginId } : undefined)

  const loadingCatalog = explore && loading && !catalogDown
  const searching = Boolean(query) || filter !== 'installed'
  const emptyText = catalogDown
    ? t('market.error')
    : searching
      ? t('pluginsTab.empty')
      : explore
        ? t('pluginsTab.exploreEmpty')
        : t('pluginsTab.installedEmpty')

  return (
    <aside className={styles.sidebar} aria-label={t('pluginsTab.title')}>
      <header className={styles.header}>
        <label className={styles.search}>
          <Search size={12} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('pluginsTab.searchShort')}
            aria-label={t('pluginsTab.searchPlaceholder')}
            spellCheck={false}
          />
        </label>
        {page === 'installed' ? <FilterMenu value={filter} onChange={setFilter} /> : null}
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => void reload(true)}
          disabled={loading}
          title={t('pluginsTab.refresh')}
          aria-label={t('pluginsTab.refresh')}
        >
          <RefreshCw size={13} className={loading ? styles.spinning : undefined} />
        </button>
      </header>

      <div className={styles.tabs} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={page === 'installed'}
          className={`${styles.tab} ${page === 'installed' ? styles.tabOn : ''}`}
          onClick={() => setPage('installed')}
        >
          {t('pluginsTab.installed')}
          <span className={styles.tabCount}>{installedCount}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={explore}
          className={`${styles.tab} ${explore ? styles.tabOn : ''}`}
          onClick={() => setPage('explore')}
        >
          {t('market.browse')}
        </button>
      </div>

      {stale ? (
        <p className={styles.notice}>
          <CloudOff size={12} />
          {t('prefs.pluginsCatalogStale')}
        </p>
      ) : null}

      <div className={styles.content}>
        {loadingCatalog && rows.length === 0 ? (
          <p className={styles.empty}>{t('pluginsTab.loading')}</p>
        ) : rows.length === 0 || catalogDown ? (
          <EmptyPreview size="compact" art={<GhostPlugins />} title={emptyText}>
            {!explore && !searching ? (
              <Button type="button" onClick={() => setPage('explore')}>
                {t('market.browse')}
              </Button>
            ) : null}
          </EmptyPreview>
        ) : (
          rows.map((row) => (
            <PluginRow
              key={row.id}
              row={row}
              installing={installing === row.id}
              onOpen={() => openMarketplace(row.id)}
              onToggle={row.installed ? () => void setPluginEnabled(row.id, !row.enabled) : null}
              onInstall={!row.installed && installable.has(row.id) ? () => install(row) : null}
            />
          ))
        )}
        {catalogDown ? (
          <div className={styles.footer}>
            <Button size="sm" type="button" onClick={() => void reload(true)}>
              {t('market.retry')}
            </Button>
          </div>
        ) : null}
        {explore ? (
          <div className={styles.footer}>
            <Button size="sm" type="button" onClick={() => openMarketplace()}>
              {t('prefs.pluginsMarketplaceOpen')}
            </Button>
          </div>
        ) : null}
      </div>
      {dialog}
    </aside>
  )
}
