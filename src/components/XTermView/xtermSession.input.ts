import { recordAgentInput } from '../../lib/agents/agentCompletionMonitor'
import { isDragOver, onWebviewDragDrop } from '../../lib/events/webviewDragDrop'
import {
  clearPtyScrollback,
  killPty,
  readClipboardPayload,
  writeClipboardText,
} from '../../lib/tauri'
import { isShellAgentType } from '../../lib/types'
import { useTerminalsStore } from '../../stores/terminalsStore'
import {
  formatDroppedPaths,
  getWheelScrollLines,
  normalizePastedText,
  resolveWheelTarget,
} from './terminalInput'
import { createTerminalKeyHandler } from './terminalKeyHandler'
import { resetTerminalModes } from './terminalModes'
import { captureTerminalPaste } from './terminalPaste'
import { writePtyChunked, writePtyWithTimeout } from './terminalWrite'
import type { XtermSessionScope } from './xtermSession.types'

export type XtermInput = {
  onWheel: (event: WheelEvent) => void
  focusTerminal: () => void
  rememberTerminalFocus: () => void
  rememberPointerFocusIntent: (event: PointerEvent) => void
  forgetTerminalFocus: (event: FocusEvent) => void
  restoreLastTerminalFocus: () => void
  releasePasteCapture: () => void
  onContextMenu: (event: MouseEvent) => void
  queueInput: (id: string, data: string) => void
}

/**
 * Wires the pane's wheel, paste, drop, keyboard, focus and context-menu handling, and the queue
 * that writes typed input to the PTY.
 */
export function createXtermInput(scope: XtermSessionScope): XtermInput {
  const {
    command,
    readOnly,
    ptyIdRef,
    ctrlCStreakRef,
    setDropActive,
    recordPromptInput,
    navigateHistory,
  } = scope.params
  const { container, terminal, state } = scope
  let writeRecoveryPending = false
  let inputFlushScheduled = false

  const getTerminalLineHeight = () => {
    const row = container.querySelector<HTMLElement>('.xterm-rows > div')
    return row?.getBoundingClientRect().height || terminal.options.fontSize || 18
  }

  const onWheel = (event: WheelEvent) => {
    const id = ptyIdRef.current
    const runtime = id ? useTerminalsStore.getState().byPtyId[id] : undefined
    // Nobody has marked the session dead yet, so keep the wheel with the app.
    const target = resolveWheelTarget({
      bufferType: terminal.buffer.active.type,
      shiftKey: event.shiftKey,
      sessionAlive: runtime?.alive !== false,
    })
    if (target === 'app') return

    const lines = getWheelScrollLines(event, getTerminalLineHeight())
    if (lines === 0) return
    event.preventDefault()
    event.stopPropagation()
    const scroll = () => {
      try {
        terminal.scrollLines(lines)
      } catch {
        /* Ignore scrolling after the terminal has been disposed. */
      }
    }
    // Restore the history buffer before scrolling a pane whose fullscreen owner died.
    if (target === 'recover') resetTerminalModes(terminal, scroll)
    else scroll()
  }
  container.addEventListener('wheel', onWheel, { passive: false, capture: true })

  const requestWriteRecovery = (id: string, source: 'input' | 'paste', error: unknown) => {
    if (source === 'paste') {
      // A timeout does not cancel the native write; restarting would destroy the live session.
      console.warn(`[pty-paste] write failed for ${id}; preserving the live session`, error)
      return
    }
    console.warn(`[pty-${source}] write failed for ${id}; requesting recovery`, error)
    if (source === 'input' && state.initialInputInFlight) {
      // Restarting now would kill the process right in the middle of
      // delivering the initial prompt, losing the session with no chance
      // to resume — let `sendInitialInput` handle the failure itself
      // (logs and gives up) instead of triggering this destructive recovery.
      console.warn(
        `[pty-input] automatic recovery SUPPRESSED on ${id}: initial prompt delivery still in progress`,
      )
      return
    }
    if (state.disposed || writeRecoveryPending || id !== ptyIdRef.current) return
    // A parked pane has no process to write to; only Resume may bring it back.
    if (useTerminalsStore.getState().byPtyId[id]?.parked) return
    writeRecoveryPending = true
    window.dispatchEvent(
      new CustomEvent('alethe:terminal-restart-request', { detail: { ptyId: id } }),
    )
    window.setTimeout(() => {
      writeRecoveryPending = false
    }, 5_000)
  }

  // Right-click, the paste event and Ctrl+V can all deliver the same clipboard once; drop an
  // identical payload that arrives again right after the first.
  let lastPaste = { text: '', at: 0 }
  const pasteText = (raw: string) => {
    try {
      if (state.disposed || readOnly || !raw) return
      const id = ptyIdRef.current
      if (!id) return
      const text = normalizePastedText(raw)
      const now = Date.now()
      if (text === lastPaste.text && now - lastPaste.at < 2_000) return
      lastPaste = { text, at: now }
      useTerminalsStore.getState().recordIo(id)
      recordPromptInput(text)
      state.inputWriteChain = state.inputWriteChain
        .then(() => writePtyChunked(id, text, terminal.modes.bracketedPasteMode))
        .catch((error) => requestWriteRecovery(id, 'paste', error))
    } catch (err) {
      console.warn('[pty-paste] ignored invalid clipboard payload:', err)
    }
  }

  // Resolve clipboard text, Explorer file drops, and native image payloads.

  const resolveClipboardPaste = async (): Promise<string> => {
    const payload = await readClipboardPayload()
    switch (payload.kind) {
      case 'text':
        return payload.text
      case 'paths':
        return formatDroppedPaths(payload.paths)
      case 'image':
        return formatDroppedPaths([payload.path])
      case 'empty':
        return ''
    }
  }

  state.unlistenDragDrop = onWebviewDragDrop((event) => {
    const p = event.payload
    if (p.type === 'enter' || p.type === 'over') {
      setDropActive(isDragOver(event, container))
    } else if (p.type === 'leave') {
      setDropActive(false)
    } else if (p.type === 'drop') {
      setDropActive(false)
      if (isDragOver(event, container) && p.paths.length > 0) {
        pasteText(formatDroppedPaths(p.paths))
        terminal.focus()
      }
    }
  })

  terminal.attachCustomKeyEventHandler(
    createTerminalKeyHandler({
      terminal,
      command,
      readOnly: Boolean(readOnly),
      ptyIdRef,
      ctrlCStreakRef,
      queueInput: (id, data) => queueInput(id, data),
      copySelection: (selection) => {
        void writeClipboardText(selection).catch(() => navigator.clipboard?.writeText(selection))
      },
      pasteClipboard: () => {
        void resolveClipboardPaste()
          .catch(() => navigator.clipboard?.readText() ?? '')
          .then(pasteText)
          .catch(() => {
            terminal.focus()
          })
      },
      killPty: (id) => void killPty(id),
      navigateHistory,
    }),
  )

  let shouldRestoreTerminalFocus = false
  const focusTerminal = () => {
    shouldRestoreTerminalFocus = true
    terminal.focus()
  }
  const rememberTerminalFocus = () => {
    shouldRestoreTerminalFocus = true
  }
  const rememberPointerFocusIntent = (event: PointerEvent) => {
    const target = event.target
    if (target instanceof Node) {
      shouldRestoreTerminalFocus = container.contains(target)
    }
  }
  const forgetTerminalFocus = (event: FocusEvent) => {
    const nextTarget = event.relatedTarget
    if (nextTarget instanceof Node && !container.contains(nextTarget)) {
      shouldRestoreTerminalFocus = false
    }
  }
  const restoreLastTerminalFocus = () => {
    if (document.visibilityState === 'hidden' || !shouldRestoreTerminalFocus) return
    terminal.focus()
  }
  container.addEventListener('pointerdown', focusTerminal, true)
  container.addEventListener('click', focusTerminal)
  container.addEventListener('focusin', rememberTerminalFocus)
  container.addEventListener('focusout', forgetTerminalFocus)
  document.addEventListener('pointerdown', rememberPointerFocusIntent, true)
  window.addEventListener('focus', restoreLastTerminalFocus)
  document.addEventListener('visibilitychange', restoreLastTerminalFocus)

  const onPaste = (event: ClipboardEvent) => {
    if (state.disposed || readOnly) return
    const raw = event.clipboardData?.getData('text/plain') ?? ''
    if (raw) {
      pasteText(raw)
      return
    }
    void resolveClipboardPaste()
      .catch(() => raw)
      .then(pasteText)
      .catch(() => {
        terminal.focus()
      })
  }
  const releasePasteCapture = captureTerminalPaste(container, onPaste)

  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (readOnly) return

    if (terminal.hasSelection()) {
      const selection = terminal.getSelection()
      if (selection) {
        void writeClipboardText(selection).catch(() => navigator.clipboard?.writeText(selection))
        terminal.clearSelection()
      }
    } else {
      void resolveClipboardPaste()
        .catch(() => navigator.clipboard?.readText() ?? '')
        .then(pasteText)
        .catch(() => {
          terminal.focus()
        })
    }
  }
  container.addEventListener('contextmenu', onContextMenu)

  const flushInput = () => {
    inputFlushScheduled = false
    if (state.disposed || !state.queuedInput) return
    const id = ptyIdRef.current
    if (!id) return
    const chunk = state.queuedInput
    state.queuedInput = ''
    state.inputWriteChain = state.inputWriteChain
      .then(() => writePtyWithTimeout(id, chunk))
      .catch((error) => requestWriteRecovery(id, 'input', error))
  }
  const queueInput = (id: string, data: string) => {
    if (id !== ptyIdRef.current || !data || writeRecoveryPending) return
    state.queuedInput += data
    if (inputFlushScheduled) return
    inputFlushScheduled = true
    queueMicrotask(flushInput)
  }
  return {
    onWheel,
    focusTerminal,
    rememberTerminalFocus,
    rememberPointerFocusIntent,
    forgetTerminalFocus,
    restoreLastTerminalFocus,
    releasePasteCapture,
    onContextMenu,
    queueInput,
  }
}

/** Sends what the person types to the PTY and clears the screen when it starts a new session. */
export function listenXtermData(
  scope: XtermSessionScope,
  deps: {
    queueInput: (id: string, data: string) => void
    scheduleResize: (force?: boolean) => void
  },
): void {
  const { command, readOnly, ptyIdRef, recordPromptInput } = scope.params
  const { terminal, horizontalScroll, state } = scope
  const { queueInput, scheduleResize } = deps
  terminal.onData((data) => {
    if (readOnly) return
    const id = ptyIdRef.current
    if (!id) return
    useTerminalsStore.getState().recordIo(id)
    const startsNewSession = recordPromptInput(data)
    recordAgentInput(id, data)
    if (state.sessionDiscovery && data.includes('\r')) state.sessionDiscovery.wake()
    if (horizontalScroll.overflowsAfterKeystroke()) scheduleResize(true)
    queueInput(id, data)
    if (startsNewSession && command && !isShellAgentType(command)) {
      state.pendingWrites = []
      state.pendingWriteLength = 0
      terminal.clear()
      terminal.scrollToBottom()
      // queueInput schedules its flush first, so this runs only after /new
      // reaches the agent and before its fresh-session output is persisted.
      queueMicrotask(() => {
        state.inputWriteChain = state.inputWriteChain
          .then(() => clearPtyScrollback(id))
          .catch((error) => console.warn('[pty-scrollback] failed to clear after /new:', error))
      })
    }
  })
}
