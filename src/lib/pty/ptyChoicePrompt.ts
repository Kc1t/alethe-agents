import { looksLikeChoicePrompt } from '../agents/agentPromptDelivery'
import { onPtyForgotten } from './ptyForgetters'

/**
 * How much recent output, controls stripped, is kept per PTY. An agent's approval menu is the last
 * thing it draws before it waits, so a short tail holds it; a longer one would keep a menu that was
 * already answered in view for longer.
 */
export const CHOICE_PROMPT_TAIL_CHARS = 800

const tails = new Map<string, string>()
const awaiting = new Set<string>()

// Cursor moves and absolute positioning start a new line, so a menu drawn in place keeps the line
// starts its patterns look for.
function screenText(chunk: string): string {
  return chunk
    .replace(/\x1b\[[0-9;]*[ABEFHf]/g, '\n')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b[PX^_].*?\x1b\\/g, '')
    .replace(/\x1b[@-_]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
}

/** Feeds a PTY's output, from any pane, mounted or not. */
export function recordPtyChoicePromptOutput(ptyId: string, chunk: string): void {
  const tail = `${tails.get(ptyId) ?? ''}${screenText(chunk)}`.slice(-CHOICE_PROMPT_TAIL_CHARS)
  tails.set(ptyId, tail)
  if (looksLikeChoicePrompt(tail)) awaiting.add(ptyId)
  else awaiting.delete(ptyId)
}

/** Whether the PTY's latest output ends on a menu waiting for the user, like a permission prompt. */
export function ptyAwaitingChoice(ptyId: string): boolean {
  return awaiting.has(ptyId)
}

export function forgetPtyChoicePrompt(ptyId: string): void {
  tails.delete(ptyId)
  awaiting.delete(ptyId)
}

onPtyForgotten(forgetPtyChoicePrompt)
