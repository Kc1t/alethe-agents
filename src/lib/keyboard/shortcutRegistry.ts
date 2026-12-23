import type { MessageKey } from '../i18n'

/** Modifiers a chord can hold. `ctrl` also matches Cmd, as every app shortcut does. */
export const SHORTCUT_MODIFIERS = ['ctrl', 'alt', 'shift'] as const
export type ShortcutModifier = (typeof SHORTCUT_MODIFIERS)[number]

export const SHORTCUT_CATEGORIES = ['general', 'panes', 'layout', 'tabs', 'projects'] as const
export type ShortcutCategory = (typeof SHORTCUT_CATEGORIES)[number]

/** Where a chord applies. `outsideTerminal` chords belong to the program in a focused terminal. */
export type ShortcutScope = 'anywhere' | 'outsideTerminal'

export type ShortcutChord = {
  readonly mods: readonly ShortcutModifier[]
  /** `KeyboardEvent.key`, compared case-insensitively. */
  readonly key: string
  /** Matched by `KeyboardEvent.code` instead, for keys whose character depends on the layout. */
  readonly code?: string
  /** Key cap shown instead of `key`, for chords that stand for a range of keys. */
  readonly display?: string
  readonly scope?: ShortcutScope
}

export type ShortcutDescriptor = {
  readonly id: string
  readonly category: ShortcutCategory
  readonly labelKey: MessageKey
  readonly chords: readonly ShortcutChord[]
}

const CTRL = ['ctrl'] as const
const CTRL_SHIFT = ['ctrl', 'shift'] as const
const CTRL_ALT = ['ctrl', 'alt'] as const
const ALT_SHIFT = ['alt', 'shift'] as const

/** Plain Ctrl+letter outside a terminal, or Ctrl+Shift+letter anywhere (see appShortcuts.ts). */
function shared(letter: string): readonly ShortcutChord[] {
  return [
    { mods: CTRL, key: letter, scope: 'outsideTerminal' },
    { mods: CTRL_SHIFT, key: letter },
  ]
}

/**
 * Every app keyboard shortcut with its default chords, in display order. The Preferences page
 * lists them and the newer layout shortcuts match against them. User remapping would layer
 * overrides on top of these defaults in `shortcutChords`, keyed by `id`.
 */
export const SHORTCUTS = [
  { id: 'findJump', category: 'general', labelKey: 'prefs.shortcutFindJump', chords: shared('p') },
  {
    id: 'toggleSidebar',
    category: 'general',
    labelKey: 'shortcuts.toggleSidebar',
    chords: shared('b'),
  },
  {
    id: 'toggleHome',
    category: 'general',
    labelKey: 'prefs.shortcutToggleHome',
    chords: [{ mods: CTRL_SHIFT, key: 'h' }],
  },
  {
    id: 'addContent',
    category: 'general',
    labelKey: 'prefs.shortcutAddContent',
    chords: [{ mods: CTRL_SHIFT, key: 'a' }],
  },
  {
    id: 'zoomIn',
    category: 'general',
    labelKey: 'shortcuts.zoomIn',
    chords: [{ mods: CTRL, key: '+' }],
  },
  {
    id: 'zoomOut',
    category: 'general',
    labelKey: 'shortcuts.zoomOut',
    chords: [{ mods: CTRL, key: '-' }],
  },
  {
    id: 'zoomReset',
    category: 'general',
    labelKey: 'shortcuts.zoomReset',
    chords: [{ mods: CTRL, key: '0' }],
  },
  {
    id: 'closeDialog',
    category: 'general',
    labelKey: 'shortcuts.closeDialog',
    chords: [{ mods: [], key: 'Escape' }],
  },
  {
    id: 'newTerminal',
    category: 'panes',
    labelKey: 'prefs.shortcutNewTerminal',
    chords: shared('t'),
  },
  {
    id: 'repeatTerminal',
    category: 'panes',
    labelKey: 'shortcuts.repeatTerminal',
    chords: [{ mods: CTRL_ALT, key: 't' }],
  },
  { id: 'newChat', category: 'panes', labelKey: 'shortcuts.newChat', chords: shared('n') },
  {
    id: 'newChatHere',
    category: 'panes',
    labelKey: 'shortcuts.newChatHere',
    chords: [{ mods: CTRL_ALT, key: 'n' }],
  },
  {
    id: 'quickShell',
    category: 'panes',
    labelKey: 'prefs.shortcutQuickShell',
    chords: [{ mods: CTRL_SHIFT, key: '`', code: 'Backquote' }],
  },
  {
    id: 'duplicatePane',
    category: 'panes',
    labelKey: 'shortcuts.duplicatePane',
    chords: [{ mods: CTRL_SHIFT, key: 'd' }],
  },
  {
    id: 'restartAgent',
    category: 'panes',
    labelKey: 'shortcuts.restartAgent',
    chords: [{ mods: CTRL_SHIFT, key: 'r' }],
  },
  { id: 'closePane', category: 'panes', labelKey: 'prefs.shortcutClosePane', chords: shared('w') },
  {
    id: 'previousPane',
    category: 'panes',
    labelKey: 'shortcuts.previousPane',
    chords: [{ mods: CTRL, key: 'PageUp' }],
  },
  {
    id: 'nextPane',
    category: 'panes',
    labelKey: 'shortcuts.nextPane',
    chords: [{ mods: CTRL, key: 'PageDown' }],
  },
  {
    id: 'focusPaneLeft',
    category: 'layout',
    labelKey: 'shortcuts.focusPaneLeft',
    chords: [{ mods: CTRL_ALT, key: 'ArrowLeft' }],
  },
  {
    id: 'focusPaneRight',
    category: 'layout',
    labelKey: 'shortcuts.focusPaneRight',
    chords: [{ mods: CTRL_ALT, key: 'ArrowRight' }],
  },
  {
    id: 'focusPaneUp',
    category: 'layout',
    labelKey: 'shortcuts.focusPaneUp',
    chords: [{ mods: CTRL_ALT, key: 'ArrowUp' }],
  },
  {
    id: 'focusPaneDown',
    category: 'layout',
    labelKey: 'shortcuts.focusPaneDown',
    chords: [{ mods: CTRL_ALT, key: 'ArrowDown' }],
  },
  {
    id: 'growPaneWidth',
    category: 'layout',
    labelKey: 'shortcuts.growPaneWidth',
    chords: [{ mods: ALT_SHIFT, key: 'ArrowRight' }],
  },
  {
    id: 'shrinkPaneWidth',
    category: 'layout',
    labelKey: 'shortcuts.shrinkPaneWidth',
    chords: [{ mods: ALT_SHIFT, key: 'ArrowLeft' }],
  },
  {
    id: 'growPaneHeight',
    category: 'layout',
    labelKey: 'shortcuts.growPaneHeight',
    chords: [{ mods: ALT_SHIFT, key: 'ArrowDown' }],
  },
  {
    id: 'shrinkPaneHeight',
    category: 'layout',
    labelKey: 'shortcuts.shrinkPaneHeight',
    chords: [{ mods: ALT_SHIFT, key: 'ArrowUp' }],
  },
  {
    id: 'expandPane',
    category: 'layout',
    labelKey: 'shortcuts.expandPane',
    chords: [{ mods: CTRL_ALT, key: 'f' }],
  },
  {
    id: 'nextTab',
    category: 'tabs',
    labelKey: 'shortcuts.nextTab',
    chords: [{ mods: CTRL, key: 'Tab' }],
  },
  {
    id: 'previousTab',
    category: 'tabs',
    labelKey: 'shortcuts.previousTab',
    chords: [{ mods: CTRL_SHIFT, key: 'Tab' }],
  },
  {
    id: 'historyBack',
    category: 'tabs',
    labelKey: 'shortcuts.historyBack',
    chords: [{ mods: ['alt'], key: 'ArrowLeft' }],
  },
  {
    id: 'historyForward',
    category: 'tabs',
    labelKey: 'shortcuts.historyForward',
    chords: [{ mods: ['alt'], key: 'ArrowRight' }],
  },
  {
    id: 'reopenClosedTab',
    category: 'tabs',
    labelKey: 'shortcuts.reopenClosedTab',
    chords: [{ mods: ['ctrl', 'alt', 'shift'], key: 't' }],
  },
  {
    id: 'movePaneToNextTab',
    category: 'tabs',
    labelKey: 'shortcuts.movePaneToNextTab',
    chords: [{ mods: CTRL_ALT, key: 'PageDown' }],
  },
  {
    id: 'movePaneToPreviousTab',
    category: 'tabs',
    labelKey: 'shortcuts.movePaneToPreviousTab',
    chords: [{ mods: CTRL_ALT, key: 'PageUp' }],
  },
  {
    id: 'openProjectByNumber',
    category: 'projects',
    labelKey: 'shortcuts.openProjectByNumber',
    chords: [{ mods: CTRL, key: '1', display: '1–9' }],
  },
  {
    id: 'newProject',
    category: 'projects',
    labelKey: 'prefs.shortcutNewProject',
    chords: [{ mods: CTRL_ALT, key: 'p' }],
  },
  {
    id: 'newGroup',
    category: 'projects',
    labelKey: 'prefs.shortcutNewGroup',
    chords: [{ mods: CTRL_SHIFT, key: 'g' }],
  },
] as const satisfies readonly ShortcutDescriptor[]

export type ShortcutId = (typeof SHORTCUTS)[number]['id']

const SHORTCUTS_BY_ID: ReadonlyMap<string, ShortcutDescriptor> = new Map(
  SHORTCUTS.map((shortcut): [string, ShortcutDescriptor] => [shortcut.id, shortcut]),
)

/** The chords that trigger a shortcut: today its defaults, later the user's override. */
export function shortcutChords(id: ShortcutId): readonly ShortcutChord[] {
  return SHORTCUTS_BY_ID.get(id)?.chords ?? []
}

type ChordEvent = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'> & {
  code?: string
  getModifierState?: (key: string) => boolean
}

/** Whether a key event is exactly this chord (no extra modifiers) in the given focus. */
export function matchesChord(
  event: ChordEvent,
  chord: ShortcutChord,
  inTerminal: boolean,
): boolean {
  const ctrl = event.ctrlKey || event.metaKey
  if (ctrl !== chord.mods.includes('ctrl')) return false
  if (event.altKey !== chord.mods.includes('alt')) return false
  if (event.shiftKey !== chord.mods.includes('shift')) return false
  // AltGr arrives as Ctrl+Alt on Windows; a character typed with it is never a shortcut.
  if (ctrl && event.altKey && event.getModifierState?.('AltGraph')) return false
  if (chord.scope === 'outsideTerminal' && inTerminal) return false
  if (chord.code) return event.code === chord.code
  return event.key.toLowerCase() === chord.key.toLowerCase()
}

/** Whether a key event triggers the shortcut through any of its chords. */
export function matchesShortcut(event: ChordEvent, id: ShortcutId, inTerminal: boolean): boolean {
  return shortcutChords(id).some((chord) => matchesChord(event, chord, inTerminal))
}

export type KeyNotation = 'mac' | 'pc'

const MODIFIER_LABELS: Record<KeyNotation, Record<ShortcutModifier, string>> = {
  mac: { ctrl: '⌘', alt: '⌥', shift: '⇧' },
  pc: { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift' },
}

const KEY_LABELS: Readonly<Record<string, string>> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Escape: 'Esc',
  Tab: 'Tab',
}

/** The notation of the platform the app runs on. */
export function platformKeyNotation(): KeyNotation {
  if (typeof navigator === 'undefined') return 'pc'
  return /Mac|iPhone|iPad/i.test(navigator.userAgent) ? 'mac' : 'pc'
}

/** The key caps of a chord, modifiers first, in the platform's notation. */
export function chordKeyCaps(chord: ShortcutChord, notation: KeyNotation): string[] {
  const labels = MODIFIER_LABELS[notation]
  const mods = SHORTCUT_MODIFIERS.filter((mod) => chord.mods.includes(mod)).map(
    (mod) => labels[mod],
  )
  const key =
    chord.display ??
    KEY_LABELS[chord.key] ??
    (chord.key.length === 1 ? chord.key.toUpperCase() : chord.key)
  return [...mods, key]
}
