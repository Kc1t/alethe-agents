import type { TFunction } from '../../../lib/i18n'
import { SHORTCUTS } from '../../../lib/keyboard/shortcutRegistry'
import type { SearchItem } from './preferences.types'
import { shortcutRowId, shortcutSectionId } from './shortcutsPage.constants'

const SHORTCUTS_KEYWORDS =
  'shortcut shortcuts keyboard keybinding hotkey keys atalho atalhos teclado tecla 快捷键 键盘 按键'

/** The Shortcuts page and each shortcut on it, so search finds an action by its name. */
export function buildShortcutSearchItems(t: TFunction): SearchItem[] {
  return [
    {
      category: 'shortcuts',
      target: shortcutSectionId('general'),
      label: t('prefs.categoryShortcuts'),
      description: t('prefs.categoryShortcutsListDesc'),
      keywords: SHORTCUTS_KEYWORDS,
    },
    ...SHORTCUTS.map((shortcut): SearchItem => ({
      category: 'shortcuts',
      target: shortcutRowId(shortcut.id),
      label: t(shortcut.labelKey),
      description: t('prefs.categoryShortcuts'),
      keywords: `${SHORTCUTS_KEYWORDS} ${shortcut.id}`,
    })),
  ]
}
