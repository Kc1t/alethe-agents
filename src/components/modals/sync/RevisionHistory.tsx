import { type Locale, useT } from '../../../lib/i18n'
import { IMPLEMENTED_SCOPES, type ImplementedScope } from '../../../lib/sync/contract'
import { type CloudRevision } from '../../../lib/tauri'
import type { Busy } from './cloudCard.types'
import syncModalStyles from './SyncModal.module.css'
import { formatWhen } from './syncText'

const HISTORY_SCOPE_LABEL = {
  settings: 'sync.history.scope.settings',
  projects: 'sync.history.scope.projects',
  tooling: 'sync.history.scope.tooling',
} as const

type RevisionHistoryProps = {
  t: ReturnType<typeof useT>
  language: Locale
  historyScope: ImplementedScope | null
  revisions: CloudRevision[] | null
  confirmRestore: number | null
  setConfirmRestore: (version: number | null) => void
  busy: Busy
  showHistory: (scope: ImplementedScope) => Promise<void>
  restore: (version: number) => Promise<void>
}

/** Revision history of one synced scope, with a confirmed restore per revision. */
export function RevisionHistory({
  t,
  language,
  historyScope,
  revisions,
  confirmRestore,
  setConfirmRestore,
  busy,
  showHistory,
  restore,
}: RevisionHistoryProps) {
  return (
    <div className={syncModalStyles.section}>
      <div className={syncModalStyles.sectionRow}>
        <span className={syncModalStyles.sectionLabel}>{t('sync.history.title')}</span>
        {IMPLEMENTED_SCOPES.map((scope) => (
          <button
            key={scope}
            type="button"
            className={historyScope === scope ? syncModalStyles.chipActive : syncModalStyles.chip}
            onClick={() => void showHistory(scope)}
          >
            {t(HISTORY_SCOPE_LABEL[scope])}
          </button>
        ))}
      </div>
      {historyScope && revisions ? (
        revisions.length === 0 ? (
          <p className={syncModalStyles.hint}>{t('sync.history.empty')}</p>
        ) : (
          <ul className={syncModalStyles.list}>
            {revisions.map((revision) => (
              <li key={revision.version} className={syncModalStyles.listRow}>
                <span className={syncModalStyles.listMain}>
                  {t('sync.history.entry', {
                    version: revision.version,
                    when: formatWhen(t, language, revision.createdAt),
                    device: revision.device?.name ?? '—',
                  })}
                </span>
                {confirmRestore === revision.version ? (
                  <span className={syncModalStyles.inlineConfirm}>
                    <button
                      type="button"
                      className={syncModalStyles.link}
                      onClick={() => setConfirmRestore(null)}
                    >
                      {t('common.cancel')}
                    </button>
                    <button
                      type="button"
                      className={syncModalStyles.linkDanger}
                      disabled={busy !== null}
                      onClick={() => void restore(revision.version)}
                    >
                      {t('sync.history.restore')}
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className={syncModalStyles.link}
                    disabled={busy !== null}
                    onClick={() => setConfirmRestore(revision.version)}
                  >
                    {t('sync.history.restore')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )
      ) : null}
      {confirmRestore !== null ? (
        <p className={syncModalStyles.hint}>
          {t('sync.history.confirmRestore', { version: confirmRestore })}
        </p>
      ) : null}
    </div>
  )
}
