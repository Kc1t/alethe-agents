import { isInsideTerminal } from './focusTargets'

/**
 * Letters whose plain Ctrl shortcut the app leaves to the program in a focused terminal
 * (readline, Claude Code's background task and todo list, and the like). Ctrl+Shift with the
 * same letter runs the app action everywhere.
 */
export const TERMINAL_SHARED_SHORTCUT_KEYS = ['b', 'n', 'p', 't', 'w'] as const

/**
 * Letters the app binds with Ctrl+Shift. A terminal never forwards these chords to its program,
 * even when the app had nothing to do. Ctrl+Shift+C and Ctrl+Shift+V stay copy and paste.
 */
export const APP_CTRL_SHIFT_KEYS = ['a', 'b', 'd', 'g', 'h', 'n', 'p', 'r', 't', 'w'] as const

type ShortcutKeyEvent = Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'
> & {
  code?: string
}

function letterOf(event: ShortcutKeyEvent): string {
  return event.key.length === 1 ? event.key.toLowerCase() : ''
}

/**
 * Ctrl+Shift with the key left of 1 (backquote on US layouts) opens a quick shell. Matched by
 * position, since Shift turns that key into another character on most layouts.
 */
export function isQuickShellChord(event: ShortcutKeyEvent): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    event.shiftKey &&
    !event.altKey &&
    event.code === 'Backquote'
  )
}

/** Whether the event is Ctrl+Shift (or Cmd+Shift) with a letter the app binds. */
export function isAppCtrlShiftChord(event: ShortcutKeyEvent): boolean {
  const letter = letterOf(event)
  return (
    ((event.ctrlKey || event.metaKey) &&
      event.shiftKey &&
      !event.altKey &&
      (APP_CTRL_SHIFT_KEYS as readonly string[]).includes(letter)) ||
    isQuickShellChord(event)
  )
}

/**
 * Whether the event triggers the app shortcut for `letter`: Ctrl+Shift+letter anywhere, or the
 * plain Ctrl+letter unless focus is in a terminal, whose program owns that key.
 */
export function matchesSharedShortcut(
  event: ShortcutKeyEvent,
  letter: (typeof TERMINAL_SHARED_SHORTCUT_KEYS)[number],
  inTerminal: boolean,
): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || letterOf(event) !== letter) return false
  return event.shiftKey || !inTerminal
}

/** Whether the event is plain Ctrl+letter (no Shift or Alt) aimed anywhere but a terminal. */
export function isPlainCtrlOutsideTerminal(event: KeyboardEvent, letter: string): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    !event.shiftKey &&
    !event.altKey &&
    letterOf(event) === letter &&
    !isInsideTerminal(event.target)
  )
}
