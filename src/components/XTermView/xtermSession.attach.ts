import { acquireAgentCompletionMonitor } from '../../lib/agents/agentCompletionMonitor'
import {
  deliverCodexPrompt,
  finishCodexInitialPrompt,
  markCodexInitialPromptPasted,
  pendingCodexInitialPrompt,
} from '../../lib/agents/agentPromptDelivery'
import { noteCodexPaneInput } from '../../lib/sessions/codexSessionTracking'
import { registerSessionClaim } from '../../lib/sessions/sessionDiscovery'
import { removeSession } from '../../lib/sessions/sessionResume'
import { attachPty, listenPtyExit, setPtyVisible, writePty } from '../../lib/tauri'
import { isShellAgentType } from '../../lib/types'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { resetTerminalModes } from './terminalModes'
import { writePtyChunked, writeReplayAtOnce } from './terminalWrite'
import type { XtermSessionIdentity } from './xtermSession.identity'
import type { XtermOutputQueue } from './xtermSession.output'
import type { XtermResize } from './xtermSession.resize'
import type { XtermStreamSync } from './xtermSession.sync'
import type { XtermSessionScope } from './xtermSession.types'

export type XtermAttach = {
  readVisibleScreenText: (rows?: number) => string
  deliverCodexInitialPrompt: (id: string, prompt: string) => Promise<boolean>
  attachExistingPty: (existingId: string) => Promise<void>
}

/** Reads the rendered screen, delivers a Codex launch prompt and reattaches to a live PTY. */
export function createXtermAttach(
  scope: XtermSessionScope,
  deps: Pick<XtermSessionIdentity, 'registerAgentInputFor'> &
    Pick<XtermStreamSync, 'registerPtyStreamListeners'> &
    Pick<XtermOutputQueue, 'afterQueuedWrites'> &
    Pick<XtermResize, 'scheduleResize'>,
): XtermAttach {
  const {
    command,
    cwd,
    initialInput,
    sessionId,
    readOnly,
    sessionPersistenceKey,
    ptyIdRef,
    onSpawnedRef,
    onInitialInputSentRef,
    onExitRef,
    onAgentCompleteRef,
    setBootPhase,
    setMemoryWait,
  } = scope.params
  const { terminal, state, emitSessionId, isPanelVisibleRef } = scope
  const { registerAgentInputFor, registerPtyStreamListeners, afterQueuedWrites, scheduleResize } =
    deps
  const readVisibleScreenText = (rows = 200): string => {
    const buffer = terminal.buffer.active
    const start = Math.max(0, buffer.length - rows)
    const lines: string[] = []
    for (let y = start; y < buffer.length; y++) {
      const line = buffer.getLine(y)
      if (line) lines.push(line.translateToString(true))
    }
    return lines.join('\n')
  }

  const deliverCodexInitialPrompt = async (id: string, prompt: string): Promise<boolean> => {
    // A startup dialog waits on the person, so give them longer than the launch deadline.
    const delivered = await deliverCodexPrompt(
      prompt,
      Date.now() + 10 * 60_000,
      {
        readScreenText: () => readVisibleScreenText(terminal.rows),
        paste: (text) => writePtyChunked(id, text, terminal.modes.bracketedPasteMode),
        submit: () => {
          noteCodexPaneInput(id)
          return writePty(id, '\r')
        },
        sleep: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
        isCancelled: () => state.disposed,
      },
      {
        alreadyPasted: () => pendingCodexInitialPrompt(id)?.pasted === true,
        onPasted: () => markCodexInitialPromptPasted(id),
      },
    )
    if (delivered) finishCodexInitialPrompt(id)
    return delivered
  }

  const resumeCodexInitialPrompt = (id: string) => {
    const prompt = initialInput?.trim()
    if (command !== 'codex' || readOnly || !prompt || !pendingCodexInitialPrompt(id)) return
    state.initialInputInFlight = true
    void deliverCodexInitialPrompt(id, prompt)
      .then((delivered) => {
        if (delivered && !state.disposed) onInitialInputSentRef.current?.()
      })
      .catch((error) => console.warn('[pty-launch] could not resume the initial prompt:', error))
      .finally(() => {
        state.initialInputInFlight = false
      })
  }

  const attachExistingPty = async (existingId: string) => {
    if (state.disposed) return
    setBootPhase('attaching')
    state.attachedPtyId = existingId
    if (command && cwd && !readOnly) {
      registerSessionClaim(command, cwd, state.attachedSessionId, sessionPersistenceKey)
      registerSessionClaim(command, cwd, state.attachedSessionId, existingId)
    }
    if (state.attachedSessionId !== sessionId) emitSessionId?.(state.attachedSessionId)
    ptyIdRef.current = existingId
    useTerminalsStore.getState().registerPty(existingId)
    registerAgentInputFor(existingId)
    onSpawnedRef.current?.(existingId)

    void setPtyVisible(existingId, isPanelVisibleRef.current).catch(() => {})

    if (command && !isShellAgentType(command)) {
      state.completionMonitor = acquireAgentCompletionMonitor({
        ptyId: existingId,
        agent: command,
        label: command,
        cwd,
        onStatusChange: (status) => useTerminalsStore.getState().setStatus(existingId, status),
        onComplete: () => onAgentCompleteRef.current?.(),
      })
    }

    // Defer replay work until the pane is visible.

    if (isPanelVisibleRef.current) {
      const replay = await attachPty(existingId)
      if (state.disposed) return
      if (replay) await writeReplayAtOnce(terminal, replay)
      if (state.disposed) return
    }

    if (!(await registerPtyStreamListeners(existingId))) return

    const exitUnlisten = await listenPtyExit(existingId, (payload) => {
      console.info(
        `[pty-launch] ${command ?? 'shell'} EXIT (attach) id=${existingId} code=${payload.code ?? '—'} reason=${payload.reason ?? '—'}`,
      )
      if (payload.reason === 'shutdown') return
      if (payload.reason === 'restarted') {
        useTerminalsStore.getState().markExited(existingId)
        return
      }
      if (payload.reason === 'suspended') {
        useTerminalsStore.getState().markSuspended(existingId)
        state.completionMonitor?.dispose()
        state.completionMonitor = null
        return
      }
      useTerminalsStore.getState().markExited(existingId)
      afterQueuedWrites(() => {
        // Checked once the output is in: a restart may have revived the pane meanwhile.
        if (useTerminalsStore.getState().byPtyId[existingId]?.alive === false) {
          resetTerminalModes(terminal)
        }
      })
      state.completionMonitor?.dispose()
      state.completionMonitor = null
      removeSession(sessionPersistenceKey)
      onExitRef.current?.(payload.code)
    })
    if (state.disposed) {
      exitUnlisten()
      return
    }
    state.unlistenExit = exitUnlisten

    resumeCodexInitialPrompt(existingId)

    scheduleResize()
    if (!state.disposed) {
      setMemoryWait?.(null)
      setBootPhase('ready')
    }
  }
  return { readVisibleScreenText, deliverCodexInitialPrompt, attachExistingPty }
}
