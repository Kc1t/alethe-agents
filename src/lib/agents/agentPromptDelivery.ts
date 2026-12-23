/**
 * Initial prompt delivery for OpenCode — extracted from `useXtermSession.ts`
 * (`sendInitialInput`) to be reusable outside the real app (e.g. the Merge
 * Center's e2e suite, which needs to send real work prompts to the same CLI
 * without duplicating/reinventing this logic). Behavior IDENTICAL to the
 * original — just parameterized (how to read the screen, how to write, how
 * to sleep, how to know if cancelled) so it works both over xterm.js's
 * rendered buffer (real app) and over the backend's raw scrollback, already
 * cleaned of ANSI (e2e).
 *
 * Every detail below was confirmed LIVE, repeatedly, against OpenCode's
 * actual behavior — these are not theoretical heuristics:
 * - scanning the raw byte stream breaks any string match (ANSI interleaved
 *   with the text) — so the source of truth is the already-rendered/clean
 *   screen, never the raw bytes;
 * - a single write with the whole prompt never shows up on screen — it
 *   needs to simulate real typing, in small chunks with a breath between
 *   each;
 * - the input box only shows the "Ask anything" placeholder when it's
 *   empty — used to decide whether it's safe to retype (nothing to
 *   duplicate);
 * - a single Enter sometimes doesn't trigger the send on its own — only
 *   resend if the screen stays EXACTLY the same (nothing happened), never
 *   use "the box emptied" as the stop criterion (the "esc interrupt"
 *   footer only shows up with text sitting in the box, not while
 *   processing anything).
 */
import { onPtyForgotten } from '../pty/ptyForgetters'

export type OpenCodePromptDeliveryIo = {
  /** Text of the screen ALREADY rendered/cleaned (no raw ANSI sequences).
   *  May be synchronous (xterm.js's local buffer, real app) or asynchronous
   *  (network round-trip to the backend, e2e) — always used with `await`. */
  readScreenText: () => string | Promise<string>
  write: (data: string) => Promise<void>
  sleep: (ms: number) => Promise<void>
  isCancelled: () => boolean
}

function normalizeForMatch(text: string): string {
  // Strips EVERYTHING that isn't a letter/digit — not just whitespace.
  // OpenCode's input box has a decorative border (vertical bar) at the
  // start of each drawn line; since it isn't whitespace, it leaked into the
  // middle of the read text whenever the prompt wrapped a line, breaking
  // any exact comparison. Normalizing both sides (screen and prompt) the
  // same way makes the border/punctuation/line-break disappear, leaving
  // only the "skeleton" of letters.
  return text.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase()
}

const PLACEHOLDER_FINGERPRINT = normalizeForMatch('Ask anything')
const TYPE_CHUNK_SIZE = 6
const TYPE_CHUNK_DELAY_MS = 30
const CONFIRM_POLL_MS = 700
const CONFIRM_ROUND_BUDGET_MS = 8_000
const MAX_ENTER_ATTEMPTS = 4

/**
 * Types `prompt` into OpenCode and confirms it was actually delivered
 * (shows up on screen) before sending the Enter that confirms the send.
 * Returns `false` if `deadline` passes without ever confirming the text on
 * screen — the caller decides what to do (the real app gives up with a
 * warning; e2e should treat this as a real test failure, never a silent
 * success).
 */
export async function deliverOpenCodePrompt(
  prompt: string,
  deadline: number,
  io: OpenCodePromptDeliveryIo,
): Promise<boolean> {
  // Uses the END of the prompt as the fingerprint, not the start: the
  // prompt is long enough to fill the whole input box on its own, and the
  // start may no longer be visible (OpenCode's own line wrapping, or the
  // box's internal scroll) by the time typing finishes — the end is always
  // where the cursor just finished writing.
  const normalizedPrompt = normalizeForMatch(prompt)
  const fingerprintStart = normalizedPrompt.slice(0, 20)
  const fingerprintEnd = normalizedPrompt.slice(-20)
  const boxLooksEmpty = async () => {
    const screenNorm = normalizeForMatch(await io.readScreenText())
    return (
      screenNorm.includes(PLACEHOLDER_FINGERPRINT) ||
      (!screenNorm.includes(fingerprintStart) && !screenNorm.includes(fingerprintEnd))
    )
  }

  const typePrompt = async () => {
    for (let index = 0; index < prompt.length; index += TYPE_CHUNK_SIZE) {
      await io.write(prompt.slice(index, index + TYPE_CHUNK_SIZE))
      await io.sleep(TYPE_CHUNK_DELAY_MS)
    }
  }

  // Each round only retypes if the box still looks empty — tested live,
  // Ctrl+U doesn't clear OpenCode's multi-line editor, so retyping over
  // text that already arrived (just not confirmed yet) stacks duplicate
  // copies in the box (visible spam). But if OpenCode simply ignored the
  // typing entirely (not ready to receive input yet), this next round
  // tries typing again.
  let confirmedOnScreen = false
  let firstRound = true
  for (let round = 0; !io.isCancelled() && !confirmedOnScreen && Date.now() < deadline; round++) {
    if (firstRound || (await boxLooksEmpty())) {
      firstRound = false
      await typePrompt()
    }
    const roundDeadline = Math.min(deadline, Date.now() + CONFIRM_ROUND_BUDGET_MS)
    while (!io.isCancelled() && Date.now() < roundDeadline) {
      const screenNorm = normalizeForMatch(await io.readScreenText())
      if (
        (fingerprintStart.length > 0 && screenNorm.includes(fingerprintStart)) ||
        (fingerprintEnd.length > 0 && screenNorm.includes(fingerprintEnd))
      ) {
        confirmedOnScreen = true
        break
      }
      await io.sleep(CONFIRM_POLL_MS)
    }
  }
  if (!confirmedOnScreen) return false

  // Confirmed live: the text arrives perfectly in the box, but a single
  // Enter sometimes doesn't trigger the send on its own. "The box emptied"
  // doesn't work as a stop criterion here. Safer criterion: compare the
  // WHOLE screen before/after — only resend Enter if the screen stays
  // EXACTLY the same (nothing happened, the Enter didn't register). As soon
  // as the screen changes in any way — it sent, or the agent already
  // started writing the response — stop right there and never resend again.
  await io.sleep(150)
  let previousScreen = await io.readScreenText()
  for (
    let attempt = 0;
    attempt < MAX_ENTER_ATTEMPTS && !io.isCancelled() && Date.now() < deadline;
    attempt++
  ) {
    await io.write('\r')
    await io.sleep(1_500)
    const currentScreen = await io.readScreenText()
    if (currentScreen !== previousScreen) break
    previousScreen = currentScreen
  }
  return true
}

// Claude's folder-trust and other startup choices default to the option an Enter would pick.
const CLAUDE_DIALOG_FINGERPRINTS = [
  'Enter to confirm',
  'trust this folder',
  'Quick safety check',
].map(normalizeForMatch)
const CLAUDE_SETTLED_MS = 1_000

export function claudeDialogOpen(screenText: string): boolean {
  const screenNorm = normalizeForMatch(screenText)
  return CLAUDE_DIALOG_FINGERPRINTS.some((fingerprint) => screenNorm.includes(fingerprint))
}

/** Resolves true once no dialog has been on screen for a moment, and false when time runs out. */
export async function waitForDialogsToClose(
  dialogOpen: (screenText: string) => boolean,
  deadline: number,
  io: {
    readScreenText: () => string | Promise<string>
    sleep: (ms: number) => Promise<void>
    isCancelled: () => boolean
  },
): Promise<boolean> {
  let clearSince: number | null = null
  while (!io.isCancelled() && Date.now() < deadline) {
    if (dialogOpen(await io.readScreenText())) {
      clearSince = null
    } else {
      clearSince ??= Date.now()
      if (Date.now() - clearSince >= CLAUDE_SETTLED_MS) return true
    }
    await io.sleep(SCREEN_POLL_MS)
  }
  return false
}

export type CodexPromptDeliveryIo = {
  readScreenText: () => string | Promise<string>
  paste: (text: string) => Promise<void>
  submit: () => Promise<void>
  sleep: (ms: number) => Promise<void>
  isCancelled: () => boolean
}

const CODEX_COMPOSER_FINGERPRINT = normalizeForMatch('for shortcuts')
// Trust, hooks-review and update dialogs: an Enter sent into one picks an option.
const CODEX_DIALOG_FINGERPRINTS = ['Press enter to continue', 'enter confirm'].map(
  normalizeForMatch,
)
const CODEX_SETTLED_MS = 1_500
const CODEX_COMPOSER_FALLBACK_MS = 15_000
const SCREEN_POLL_MS = 250

function codexDialogOpen(screenNorm: string): boolean {
  return CODEX_DIALOG_FINGERPRINTS.some((fingerprint) => screenNorm.includes(fingerprint))
}

async function waitForCodexScreen(
  deadline: number,
  io: CodexPromptDeliveryIo,
  accepts: (screenNorm: string, startedAt: number) => boolean,
): Promise<boolean> {
  const startedAt = Date.now()
  let acceptedSince: number | null = null
  while (!io.isCancelled() && Date.now() < deadline) {
    const screenNorm = normalizeForMatch(await io.readScreenText())
    if (codexDialogOpen(screenNorm) || !accepts(screenNorm, startedAt)) {
      acceptedSince = null
    } else {
      acceptedSince ??= Date.now()
      if (Date.now() - acceptedSince >= CODEX_SETTLED_MS) return true
    }
    await io.sleep(SCREEN_POLL_MS)
  }
  return false
}

const codexComposerShown = (screenNorm: string, startedAt: number) =>
  screenNorm.includes(CODEX_COMPOSER_FINGERPRINT) ||
  Date.now() - startedAt >= CODEX_COMPOSER_FALLBACK_MS

const CODEX_PASTED_PLACEHOLDER = /pastedcontent\d+chars/

export type CodexPromptDeliveryOptions = {
  alreadyPasted?: () => boolean
  onPasted?: () => void
}

export async function deliverCodexPrompt(
  prompt: string,
  deadline: number,
  io: CodexPromptDeliveryIo,
  options: CodexPromptDeliveryOptions = {},
): Promise<boolean> {
  const fingerprint = normalizeForMatch(prompt).slice(-20)
  const promptShown = (screenNorm: string) =>
    (fingerprint.length > 0 && screenNorm.includes(fingerprint)) ||
    CODEX_PASTED_PLACEHOLDER.test(screenNorm)

  const alreadyPasted = () => options.alreadyPasted?.() === true
  if (!alreadyPasted()) {
    if (!(await waitForCodexScreen(deadline, io, codexComposerShown))) return false
    const screenBeforePaste = normalizeForMatch(await io.readScreenText())
    if (io.isCancelled()) return false
    if (!alreadyPasted()) {
      options.onPasted?.()
      if (!promptShown(screenBeforePaste)) {
        await io.paste(prompt)
        const confirmDeadline = Math.min(deadline, Date.now() + CONFIRM_ROUND_BUDGET_MS)
        while (!io.isCancelled() && Date.now() < confirmDeadline) {
          const screenNorm = normalizeForMatch(await io.readScreenText())
          if (promptShown(screenNorm) || screenNorm !== screenBeforePaste) break
          await io.sleep(CONFIRM_POLL_MS)
        }
      }
    }
  }

  let submitted = false
  for (
    let attempt = 0;
    attempt < MAX_ENTER_ATTEMPTS && !io.isCancelled() && Date.now() < deadline;
    attempt++
  ) {
    if (!(await waitForCodexScreen(deadline, io, () => true))) break
    const screenBefore = await io.readScreenText()
    if (io.isCancelled()) break
    await io.submit()
    submitted = true
    await io.sleep(1_500)
    if ((await io.readScreenText()) !== screenBefore) break
  }
  return submitted
}

type CodexInitialPromptLaunch = { pasted: boolean }

const pendingCodexInitialPrompts = new Map<string, CodexInitialPromptLaunch>()

export function beginCodexInitialPrompt(ptyId: string): void {
  pendingCodexInitialPrompts.set(ptyId, { pasted: false })
}

export function pendingCodexInitialPrompt(ptyId: string): CodexInitialPromptLaunch | undefined {
  return pendingCodexInitialPrompts.get(ptyId)
}

export function markCodexInitialPromptPasted(ptyId: string): void {
  const launch = pendingCodexInitialPrompts.get(ptyId)
  if (launch) launch.pasted = true
}

export function finishCodexInitialPrompt(ptyId: string): void {
  pendingCodexInitialPrompts.delete(ptyId)
}

onPtyForgotten(finishCodexInitialPrompt)

export const SUBMIT_SETTLE_MS = 150
const ENTER_CHECK_MS = 1_500

export type PromptSubmitIo = {
  writeChunked: (text: string) => Promise<void>
  write: (data: string) => Promise<void>
  sleep: (ms: number) => Promise<void>
  // throwing leaves the pasted text unsent
  beforeEnter?: () => void
  // given, an Enter that changed nothing on screen is pressed once more
  readScreenText?: () => Promise<string>
  // whether an Enter now could pick an option for the person
  isAsking?: () => Promise<boolean>
}

export async function pasteAndSubmit(text: string, io: PromptSubmitIo): Promise<void> {
  await io.writeChunked(text)
  await io.sleep(SUBMIT_SETTLE_MS)
  const before = await io.readScreenText?.()
  io.beforeEnter?.()
  await io.write('\r')
  if (before === undefined) return
  await io.sleep(ENTER_CHECK_MS)
  if ((await io.readScreenText?.()) !== before || (await io.isAsking?.())) return
  await io.write('\r')
}

const YES_OPTION = /^\s*[│┃]?\s*[❯›>●]?\s*1[.)]\s+(?:Yes|Allow)\b/m
const MARKED_OPTION = /^\s*[│┃]?\s*[❯›>●]\s*\d+[.)]\s+/m
const CHOICE_PROMPT_LINES = [
  /\bAllow once\b.*\b(?:Reject|Deny)\b/i,
  /\b(?:press enter to continue|enter confirm)\b/i,
]

// an Enter on an agent's own approval menu would pick its highlighted option
// `needsMark` asks for a highlighted option too: an answer can hold a line like "1. Yes, it works"
export function looksLikeChoicePrompt(screen: string, needsMark = false): boolean {
  if (YES_OPTION.test(screen) && (!needsMark || MARKED_OPTION.test(screen))) return true
  if (
    screen.split('\n').some((line) => CHOICE_PROMPT_LINES.some((pattern) => pattern.test(line)))
  ) {
    return true
  }
  return MARKED_OPTION.test(screen) && /\benter to select\b/i.test(screen)
}

export type ScreenBuffer = {
  baseY: number
  cursorY: number
  length: number
  getLine: (
    y: number,
  ) => { translateToString: (trimRight?: boolean) => string; isWrapped?: boolean } | undefined
}

// Claude Code draws inline from the top, so its menu can sit far above the bottom row
export function readLiveScreen(buffer: ScreenBuffer, rows: number): string {
  const end = Math.min(
    buffer.length,
    Math.max(buffer.baseY + rows, buffer.baseY + buffer.cursorY + 1),
  )
  const lines: string[] = []
  for (let y = Math.max(0, buffer.baseY); y < end; y++) {
    const line = buffer.getLine(y)
    if (line) lines.push(line.translateToString(true))
  }
  return lines.join('\n')
}

export function readRecentLines(
  buffer: Pick<ScreenBuffer, 'length' | 'getLine'>,
  count: number,
): string {
  const lines: string[] = []
  for (let y = Math.max(0, buffer.length - count); y < buffer.length; y++) {
    const line = buffer.getLine(y)
    if (!line) continue
    const text = line.translateToString(true)
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text
    else lines.push(text)
  }
  return lines.join('\n')
}

export class TerminalPromptOpenError extends Error {
  constructor() {
    super('The terminal is showing a choice prompt')
    this.name = 'TerminalPromptOpenError'
  }
}

// a hidden pane gets no output, so its screen cannot be checked for a choice menu
export class PaneHiddenError extends Error {
  constructor() {
    super('The terminal pane is not visible')
    this.name = 'PaneHiddenError'
  }
}
