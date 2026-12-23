import { type ReactElement, useState } from 'react'

import { type MessageKey, useT } from '../../../../lib/i18n'
import { pickDirectory } from '../../../../lib/platform/dialog'
import { trustedFolderChoice } from '../../../../lib/tauri'
import { Button } from '../../../ui/Button'
import { SettingRow } from './rowControls'
import styles from './TrustedFolders.module.css'
import { useOrchestrationSettings } from './useOrchestrationSettings'

const REFUSALS = {
  tooBroad: 'prefs.trustedFoldersTooBroad',
  wsl: 'prefs.trustedFoldersWsl',
} as const satisfies Record<string, MessageKey>

/** The folders where agents start without asking. Nothing but this screen changes the list. */
export function TrustedFolders(): ReactElement {
  const t = useT()
  const { settings, save } = useOrchestrationSettings()
  const [error, setError] = useState<string | null>(null)
  const folders = settings.trustedFolders ?? []

  const keep = (next: string[]) => save({ trustedFolders: next.length > 0 ? next : undefined })

  const add = async () => {
    setError(null)
    try {
      const picked = await pickDirectory()
      if (!picked) return
      const choice = await trustedFolderChoice(picked)
      if (choice.kind === 'refused') setError(t(REFUSALS[choice.value]))
      else if (!folders.includes(choice.value)) keep([...folders, choice.value])
    } catch (failure) {
      setError(String(failure))
    }
  }

  return (
    <SettingRow stacked label={t('prefs.trustedFolders')} hint={t('prefs.trustedFoldersHint')}>
      {folders.length > 0 ? (
        <ul className={styles.list}>
          {folders.map((folder) => (
            <li className={styles.folder} key={folder}>
              <span className={styles.path}>{folder}</span>
              <Button
                variant="danger-quiet"
                size="sm"
                type="button"
                aria-label={t('prefs.trustedFoldersRemoveOne', { folder })}
                onClick={() => keep(folders.filter((other) => other !== folder))}
              >
                {t('prefs.trustedFoldersRemove')}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      <Button className={styles.add} size="sm" type="button" onClick={() => void add()}>
        {t('prefs.trustedFoldersAdd')}
      </Button>
    </SettingRow>
  )
}
