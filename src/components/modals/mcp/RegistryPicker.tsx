import { useEffect, useState } from 'react'

import { useT } from '../../../lib/i18n'
import {
  type McpCatalogEntry,
  type McpInstallOption,
  type McpRegistryPage,
  mcpRegistrySearch,
} from '../../../lib/tauri'
import styles from './AddServerFlow.module.css'

type RegistryFilter = 'all' | 'local' | 'remote'

export function RegistryPicker({
  onPick,
}: {
  onPick: (entry: McpCatalogEntry, install: McpInstallOption) => void
}) {
  const t = useT()
  const [term, setTerm] = useState('')
  const [kind, setKind] = useState<RegistryFilter>('all')
  const [page, setPage] = useState<McpRegistryPage | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('loading')

  useEffect(() => {
    let cancelled = false
    setState('loading')
    const timer = window.setTimeout(() => {
      void mcpRegistrySearch(term.trim() || undefined)
        .then((next) => {
          if (cancelled) return
          setPage(next)
          setState('idle')
        })
        .catch(() => {
          if (cancelled) return
          setPage(null)
          setState('error')
        })
    }, 320)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [term])

  const entries = (page?.entries ?? []).filter((entry) =>
    kind === 'all'
      ? true
      : entry.installs.some((install) =>
          kind === 'local' ? install.kind === 'stdio' : install.kind !== 'stdio',
        ),
  )

  return (
    <div className={styles.registry}>
      <div className={styles.field}>
        <input
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder={t('mcp.registrySearch')}
          aria-label={t('mcp.registrySearch')}
        />
      </div>

      <div className={styles.registryToolbar}>
        <div className={styles.segmented} role="group" aria-label={t('mcp.registryFilter')}>
          {(['all', 'local', 'remote'] as RegistryFilter[]).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={kind === option}
              onClick={() => setKind(option)}
            >
              {t(`mcp.registryFilter.${option}`)}
            </button>
          ))}
        </div>
        {state === 'idle' ? (
          <span className={styles.hint}>{t('mcp.registryCount', { count: entries.length })}</span>
        ) : null}
      </div>

      {page?.staleSince ? (
        <span className={styles.hint}>
          {t('mcp.registryStale', {
            date: new Date(page.staleSince).toLocaleDateString(),
          })}
        </span>
      ) : null}

      {state === 'error' ? (
        <span className={styles.hint}>{t('mcp.registryOffline')}</span>
      ) : state === 'loading' ? (
        <span className={styles.hint}>{t('mcp.registryLoading')}</span>
      ) : entries.length > 0 ? (
        <div className={styles.registryList}>
          {entries.map((entry) => (
            <div key={entry.id} className={styles.registryEntry}>
              <div className={styles.registryHead}>
                <b>{entry.title}</b>
                <span className={styles.registryVersion}>{entry.version}</span>
              </div>
              <p className={styles.registryDescription}>{entry.description}</p>
              <div className={styles.registryInstalls}>
                {entry.installs.map((install) => (
                  <button
                    key={`${install.kind}:${install.label}`}
                    type="button"
                    className={styles.registryInstall}
                    onClick={() => onPick(entry, install)}
                    title={install.label}
                  >
                    {install.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <span className={styles.hint}>{t('mcp.registryNoResults')}</span>
      )}
    </div>
  )
}
