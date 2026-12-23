import { type MessageKey, useT } from '../../../lib/i18n'
import {
  chordKeyCaps,
  platformKeyNotation,
  SHORTCUT_CATEGORIES,
  type ShortcutCategory,
  type ShortcutDescriptor,
  SHORTCUTS,
} from '../../../lib/keyboard/shortcutRegistry'
import { KbdChord } from '../../ui/Kbd'
import { SettingsSection } from './primitives'
import { shortcutRowId, shortcutSectionId } from './shortcutsPage.constants'
import styles from './ShortcutsPage.module.css'

const CATEGORY_COPY: Record<ShortcutCategory, { title: MessageKey; description: MessageKey }> = {
  general: { title: 'shortcuts.categoryGeneral', description: 'shortcuts.categoryGeneralDesc' },
  panes: { title: 'shortcuts.categoryPanes', description: 'shortcuts.categoryPanesDesc' },
  layout: { title: 'shortcuts.categoryLayout', description: 'shortcuts.categoryLayoutDesc' },
  tabs: { title: 'shortcuts.categoryTabs', description: 'shortcuts.categoryTabsDesc' },
  projects: { title: 'shortcuts.categoryProjects', description: 'shortcuts.categoryProjectsDesc' },
}

function ShortcutRow({ shortcut }: { shortcut: ShortcutDescriptor }) {
  const t = useT()
  const notation = platformKeyNotation()
  return (
    <div className={styles.row} data-setting-id={shortcutRowId(shortcut.id)} tabIndex={-1}>
      <span className={styles.label}>{t(shortcut.labelKey)}</span>
      <span className={styles.chords}>
        {shortcut.chords.map((chord) => {
          const keys = chordKeyCaps(chord, notation)
          return (
            <span key={keys.join('+')} className={styles.chord}>
              <KbdChord keys={keys} aria-label={keys.join('+')} />
              {chord.scope === 'outsideTerminal' ? (
                <span className={styles.scope}>{t('shortcuts.outsideTerminal')}</span>
              ) : null}
            </span>
          )
        })}
      </span>
    </div>
  )
}

/** Read-only list of every app keyboard shortcut, grouped by what it acts on. */
export function ShortcutsPage() {
  const t = useT()
  return (
    <>
      {SHORTCUT_CATEGORIES.map((category) => (
        <SettingsSection
          key={category}
          id={shortcutSectionId(category)}
          title={t(CATEGORY_COPY[category].title)}
          description={t(CATEGORY_COPY[category].description)}
        >
          <div className={styles.list}>
            {SHORTCUTS.filter((shortcut) => shortcut.category === category).map((shortcut) => (
              <ShortcutRow key={shortcut.id} shortcut={shortcut} />
            ))}
          </div>
        </SettingsSection>
      ))}
    </>
  )
}
