import {
  claudeDialogOpen,
  deliverOpenCodePrompt,
  looksLikeChoicePrompt,
  waitForDialogsToClose,
} from '../../lib/agents/agentPromptDelivery'
import { ptyLastIoAt } from '../../lib/pty/ptyIoClock'
import { writePty } from '../../lib/tauri'
import { isBackgroundLaunch } from '../../lib/terminals/agentLaunches'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { writePtyChunked } from './terminalWrite'
import type { XtermAttach } from './xtermSession.attach'
import type { XtermSessionScope } from './xtermSession.types'

/** Types the launch prompt into a freshly spawned agent once it is ready to take it. */
export async function sendInitialInput(
  scope: XtermSessionScope,
  deps: Pick<XtermAttach, 'readVisibleScreenText' | 'deliverCodexInitialPrompt'>,
  response: { id: string },
  prompt: string,
): Promise<void> {
  const { command, onInitialInputSentRef, sessionPersistenceKey } = scope.params
  const isInBackground = isBackgroundLaunch(sessionPersistenceKey)
  const { terminal, state } = scope
  const { readVisibleScreenText, deliverCodexInitialPrompt } = deps
  // "Quiet output for 700ms" is the WRONG signal for OpenCode —
  // confirmed live, repeatedly: it goes quiet as soon as the
  // welcome screen finishes drawing, well before it's done
  // connecting to MCP servers (the footer shows "4 MCP" — likely
  // that connection, not the UI, is what actually takes a while).
  // A fixed minimum wait didn't fix it either (confirmed live: it
  // sent early and the screen stayed empty). For OpenCode,
  // "readiness" is now checked a different way — by reading the
  // actually-rendered screen (see the isOpencode block below)
  // instead of guessing by time — just a short wait here so it
  // doesn't type over the very first paint. Other providers keep
  // the old criterion, which never had this problem.
  const isOpencode = command === 'opencode'
  const earliestSendAt = Date.now() + (isOpencode ? 4_000 : 1_500)
  const timedSendAt = Date.now() + 4_000
  // Deadline much larger than the minimum, as a safety net: with a
  // heavy panel (another TUI terminal) open alongside, the
  // WebView's main thread can get congested enough to delay even
  // this loop's own setTimeouts — tested live, only a much larger
  // ceiling (2min) guarantees enough wall-clock time even with
  // delayed ticks.
  const deadline = Date.now() + 120_000
  let readyToSend = false
  while (!state.disposed && Date.now() < deadline) {
    await new Promise((resolve) => window.setTimeout(resolve, 250))
    const runtime = useTerminalsStore.getState().byPtyId[response.id]
    const quietFor = runtime ? Date.now() - (ptyLastIoAt(response.id) ?? runtime.spawnedAt) : 0
    // OpenCode: only the fixed minimum wait matters (earliestSendAt
    // already covers it). Other providers: keep the old "quiet
    // output" criterion, which never had this problem.
    const settled = isOpencode || quietFor >= 700 || Date.now() >= timedSendAt
    if (Date.now() >= earliestSendAt && runtime?.alive && settled) {
      readyToSend = true
      break
    }
  }
  if (state.disposed || !readyToSend) return
  try {
    try {
      if (!isInBackground) terminal.focus()
    } catch {
      /* pane may already be unmounting — ignore */
    }
    if (isOpencode) {
      // Instead of guessing "readiness" by time or scanning the
      // raw byte stream (interleaved \x1b escape codes broke any
      // string match), reads the screen already RENDERED by
      // xterm.js itself — the same buffer it uses to draw, with
      // every ANSI code already applied and resolved to plain
      // text. The typing/confirmation logic itself lives in
      // `agentPromptDelivery.ts` (extracted to be reusable outside
      // this component, e.g. by the e2e suite — see
      // `e2e/support/openCodePrompt.ts` — without duplicating or
      // reinventing something already tested live).
      const delivered = await deliverOpenCodePrompt(prompt, deadline, {
        readScreenText: readVisibleScreenText,
        write: (data) => writePty(response.id, data),
        sleep: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
        isCancelled: () => state.disposed,
      })
      if (!delivered) {
        console.warn(
          `[pty-launch] opencode did not confirm the typed text on screen before the deadline id=${response.id}`,
        )
        return
      }
    } else if (command === 'codex') {
      const delivered = await deliverCodexInitialPrompt(response.id, prompt)
      if (!delivered) {
        console.warn(
          `[pty-launch] codex did not take the initial prompt before the deadline id=${response.id}`,
        )
        return
      }
    } else {
      // Nobody chose to type into a terminal opened by an agent, so there any question waits for
      // the person, not only the ones Claude is known to open with.
      const asksFirst = (screen: string) =>
        (command === 'claude' && claudeDialogOpen(screen)) ||
        (isInBackground && (claudeDialogOpen(screen) || looksLikeChoicePrompt(screen)))
      if (command === 'claude' || isInBackground) {
        const ready = await waitForDialogsToClose(asksFirst, deadline, {
          readScreenText: () => readVisibleScreenText(terminal.rows),
          sleep: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
          isCancelled: () => state.disposed,
        })
        if (!ready) return
      }
      await writePtyChunked(response.id, prompt, terminal.modes.bracketedPasteMode)
      await new Promise((resolve) => window.setTimeout(resolve, 150))
      await writePty(response.id, '\r')
      // A CLI still drawing its first screen swallows the first returns, so the text stays
      // typed but unsent. Extra ones only submit empty, but never into a Claude dialog.
      for (const delay of [1_200, 3_000, 6_000]) {
        window.setTimeout(() => {
          if (state.disposed) return
          if (asksFirst(readVisibleScreenText(terminal.rows))) return
          void writePty(response.id, '\r').catch(() => {})
        }, delay)
      }
    }
    onInitialInputSentRef.current?.()
  } catch (error) {
    console.warn('[pty-launch] could not send the initial prompt:', error)
  }
}
