import type { ShortcutCategory } from '../../../lib/keyboard/shortcutRegistry'

/** The settings target a Preferences search result scrolls to for a shortcut category. */
export function shortcutSectionId(category: ShortcutCategory): string {
  return `shortcuts-${category}`
}

/** The settings target of one shortcut's row. */
export function shortcutRowId(id: string): string {
  return `shortcut-${id}`
}
