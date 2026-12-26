import { Plus, RotateCcw, Trash2 } from 'lucide-react'
import { useMemo } from 'react'

import { useT } from '../../../../lib/i18n'
import {
  builtinShortcuts,
  resolveShortcuts,
} from '../../../../lib/orchestrator/orchestratorShortcuts'
import type { OrchestratorShortcut, ShortcutRule } from '../../../../lib/types'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { Button } from '../../../ui/Button'
import { Dropdown } from '../../../ui/Dropdown'
import { Input } from '../../../ui/Input'
import styles from './ShortcutsSettings.module.css'

export function ShortcutsSettings() {
  const t = useT()
  const storedShortcuts = useProjectsStore((state) => state.preferences.orchestratorShortcuts)
  const setPreferences = useProjectsStore((state) => state.setPreferences)
  const shortcuts = useMemo(() => resolveShortcuts(storedShortcuts, t), [storedShortcuts, t])
  const builtins = useMemo(() => builtinShortcuts(t), [t])
  const ruleOptions = useMemo(
    () => [
      { value: 'any', label: t('prefs.shortcutRuleAny') },
      { value: 'finished', label: t('prefs.shortcutRuleFinished') },
      { value: 'finishedIsolated', label: t('prefs.shortcutRuleIsolated') },
    ],
    [t],
  )
  const saveShortcuts = (next: OrchestratorShortcut[]) =>
    setPreferences({ orchestratorShortcuts: next })
  const updateShortcut = (index: number, patch: Partial<OrchestratorShortcut>) =>
    saveShortcuts(shortcuts.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  const restoreDefaults = () => setPreferences({ orchestratorShortcuts: null })

  return (
    <>
      {shortcuts.length === 0 ? (
        <div className={styles.empty}>
          <span className={styles.emptyNote}>{t('prefs.shortcutsEmpty')}</span>
          <Button size="sm" type="button" onClick={restoreDefaults}>
            <RotateCcw size={13} />
            {t('prefs.shortcutsRestoreDefaults')}
          </Button>
        </div>
      ) : (
        <div className={styles.list}>
          {shortcuts.map((shortcut, index) => {
            const isBuiltin = builtins.some((entry) => entry.id === shortcut.id)
            return (
              <div key={shortcut.id} className={styles.shortcut}>
                <Input
                  value={shortcut.name}
                  aria-label={t('prefs.shortcutName')}
                  onChange={(event) => updateShortcut(index, { name: event.target.value })}
                />
                <Dropdown
                  rootClassName={styles.rule}
                  value={shortcut.rule}
                  ariaLabel={t('prefs.shortcutRule')}
                  onChange={(value) => updateShortcut(index, { rule: value as ShortcutRule })}
                  options={ruleOptions}
                />
                <textarea
                  className={styles.text}
                  value={shortcut.text}
                  rows={3}
                  aria-label={t('prefs.shortcutText')}
                  onChange={(event) => updateShortcut(index, { text: event.target.value })}
                />
                <div className={styles.actions}>
                  <Button
                    size="sm"
                    type="button"
                    disabled={!isBuiltin}
                    onClick={() => {
                      const original = builtins.find((entry) => entry.id === shortcut.id)
                      if (original) updateShortcut(index, original)
                    }}
                  >
                    <RotateCcw size={13} />
                    {t('prefs.shortcutRestore')}
                  </Button>
                  <Button
                    variant="danger-quiet"
                    size="sm"
                    type="button"
                    onClick={() => saveShortcuts(shortcuts.filter((_, i) => i !== index))}
                  >
                    <Trash2 size={13} />
                    {t('prefs.shortcutDelete')}
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
      <p className={styles.hint}>{t('prefs.shortcutPlaceholders')}</p>
      <Button
        size="sm"
        type="button"
        onClick={() =>
          saveShortcuts([
            ...shortcuts,
            {
              id: `custom-${crypto.randomUUID()}`,
              name: t('prefs.shortcutNewName'),
              text: '',
              rule: 'any',
            },
          ])
        }
      >
        <Plus size={13} />
        {t('prefs.shortcutAdd')}
      </Button>
    </>
  )
}
