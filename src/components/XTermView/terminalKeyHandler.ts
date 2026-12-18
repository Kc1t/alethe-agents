import type { Terminal } from '@xterm/xterm'
import type { MutableRefObject } from 'react'

import { getLocale, translate } from '../../lib/i18n'
import { isAppCtrlShiftChord } from '../../lib/keyboard/appShortcuts'
import type { AgentType } from '../../lib/types'
import { type CtrlCStreak, nextCtrlCStreak } from './ctrlCEscalation'

/** Delay between Claude Code's Ctrl+X and Ctrl+S when Ctrl+Enter sends right away. */
const CLAUDE_SEND_NOW_GAP_MS = 60
/** A killed TUI leaves the cursor inside its frame; the notice must land below it. */
const CURSOR_TO_LAST_ROW = '\x1b[999;1H'

export type TerminalKeyHandlerDeps = {
  terminal: Pick<Terminal, 'hasSelection' | 'getSelection' | 'clearSelection' | 'write'>
  command: AgentType | null | undefined
  readOnly: boolean
  ptyIdRef: MutableRefObject<string | null>
  ctrlCStreakRef: MutableRefObject<CtrlCStreak>
  queueInput: (id: string, data: string) => void
  copySelection: (text: string) => void
  pasteClipboard: () => void
  killPty: (id: string) => void
  navigateHistory: (direction: 'up' | 'down') => void
}

function isZoomKey(key: string, code: string): boolean {
  return (
    ['+', '=', '-', '_', '0'].includes(key) ||
    code === 'NumpadAdd' ||
    code === 'NumpadSubtract' ||
    code === 'Numpad0'
  )
}

/**
 * Builds xterm's custom key handler. Returning false keeps xterm from sending the key to the PTY.
 * The app's window shortcuts run first (capture phase), so a key they consumed arrives here
 * with defaultPrevented and is never also typed into the program.
 */
export function createTerminalKeyHandler(deps: TerminalKeyHandlerDeps) {
  const { terminal, command, readOnly, ptyIdRef, ctrlCStreakRef, queueInput } = deps

  return (event: KeyboardEvent): boolean => {
    if (event.type !== 'keydown') return true
    if (event.defaultPrevented) return false
    // xterm.js sends a bare \r for Shift+Enter, so it submitted instead of
    // adding a line. ESC+CR is what Claude Code's /terminal-setup binds: both
    // Claude Code and Codex read it as a newline, and line editors ignore it.
    if (
      (command === 'claude' || command === 'codex') &&
      event.key === 'Enter' &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.isComposing
    ) {
      event.preventDefault()
      const id = ptyIdRef.current
      if (!readOnly && id) queueInput(id, '\x1b\r')
      return false
    }
    const ctrl = event.ctrlKey || event.metaKey
    // Ctrl/Cmd+Enter sends right away, like Warp: in Claude Code that is its
    // ctrl+x ctrl+s "send now", which submits the typed text whether the
    // agent is idle or mid-turn (where a plain Enter only queues it).
    if (
      ctrl &&
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.altKey &&
      !event.isComposing &&
      command === 'claude'
    ) {
      event.preventDefault()
      const id = ptyIdRef.current
      if (!readOnly && id) {
        queueInput(id, '\x18')
        window.setTimeout(() => queueInput(id, '\x13'), CLAUDE_SEND_NOW_GAP_MS)
      }
      return false
    }
    if (!ctrl || event.altKey) return true

    const key = event.key.toLowerCase()
    if (isZoomKey(key, event.code)) return false

    if (key === 'c' && terminal.hasSelection()) {
      const selection = terminal.getSelection()
      if (selection) {
        deps.copySelection(selection)
        terminal.clearSelection()
        return false
      }
    }
    // Ctrl+Shift+C is copy only: with nothing selected it does nothing rather than interrupt.
    if (key === 'c' && event.shiftKey) return false
    const id = ptyIdRef.current
    if (key === 'c' && !readOnly && id) {
      const { streak, action } = nextCtrlCStreak(ctrlCStreakRef.current, Date.now())
      ctrlCStreakRef.current = streak
      const locale = getLocale()
      if (action === 'kill') {
        terminal.write(
          `${CURSOR_TO_LAST_ROW}\r\n\x1b[33m${translate(locale, 'term.ctrlCForceStopped')}\x1b[0m\r\n`,
        )
        deps.killPty(id)
        return false
      }
      // Dim, on its own line; the Ctrl+C itself still reaches the program.
      if (action === 'hint') {
        terminal.write(`\r\n\x1b[2m${translate(locale, 'term.ctrlCForceStopHint')}\x1b[22m\r\n`)
      }
    }

    if (key === 'v' && !readOnly) {
      event.preventDefault()
      deps.pasteClipboard()
      return false
    }

    // App chords never reach the program, even when the app had nothing to do with them.
    if (isAppCtrlShiftChord(event)) return false

    if (!readOnly && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      deps.navigateHistory(event.key === 'ArrowUp' ? 'up' : 'down')
      return false
    }
    return true
  }
}
