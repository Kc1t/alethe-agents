import { Terminal } from '@xterm/xterm'

import { agentInputFor } from '../agents/agentInputRegistry'
import {
  claudeDialogOpen,
  looksLikeChoicePrompt,
  readLiveScreen,
} from '../agents/agentPromptDelivery'
import { onPtyForgotten } from '../pty/ptyForgetters'
import { ptyLastIoAt } from '../pty/ptyIoClock'
import { computeVisibleFocusedPtyIds } from '../pty/ptyVisibility'
import { attachPty, lastPtySize } from '../tauri'

const REPLAY_BYTES = 256 * 1024
const DEFAULT_SIZE = { cols: 120, rows: 40 }

type Screen = { text: string; bracketedPaste: boolean }

const questions = new Map<string, { at: number | undefined; readAt: number; isOpen: boolean }>()
onPtyForgotten((ptyId) => questions.delete(ptyId))

/** Draws the PTY's saved output out of sight, because a pane nobody sees gets none. */
async function replayedScreen(ptyId: string): Promise<Screen> {
  const replay = await attachPty(ptyId, REPLAY_BYTES)
  const terminal = new Terminal({
    ...(lastPtySize(ptyId) ?? DEFAULT_SIZE),
    allowProposedApi: true,
    scrollback: 0,
  })
  try {
    await new Promise<void>((resolve) => terminal.write(replay, resolve))
    return {
      text: readLiveScreen(terminal.buffer.active, terminal.rows),
      bracketedPaste: terminal.modes.bracketedPasteMode,
    }
  } finally {
    terminal.dispose()
  }
}

function isStreaming(ptyId: string): boolean {
  return computeVisibleFocusedPtyIds().visible.has(ptyId)
}

/** What the terminal shows right now, whether or not a pane shows it. */
export async function screenText(ptyId: string): Promise<string> {
  const pane = isStreaming(ptyId) ? agentInputFor(ptyId) : null
  if (pane) return pane.readScreen((lastPtySize(ptyId) ?? DEFAULT_SIZE).rows)
  return (await replayedScreen(ptyId)).text
}

/** Whether a paste reaches the agent as one, instead of as typed lines. */
export async function takesBracketedPaste(ptyId: string): Promise<boolean> {
  return (await replayedScreen(ptyId)).bracketedPaste
}

/**
 * Whether the agent stopped at a question that only the person answers. While it prints, an answer
 * up to `maximumAge` ms old will do.
 */
export async function isAskingThePerson(ptyId: string, maximumAge = 0): Promise<boolean> {
  const at = ptyLastIoAt(ptyId)
  const readAt = Date.now()
  const known = questions.get(ptyId)
  if (known && at !== undefined && known.at === at) return known.isOpen
  if (known && readAt - known.readAt < maximumAge) return known.isOpen
  const text = await screenText(ptyId)
  const isOpen = looksLikeChoicePrompt(text, true) || claudeDialogOpen(text)
  questions.set(ptyId, { at, readAt, isOpen })
  return isOpen
}
