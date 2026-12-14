import { armAgentSubmit } from '../../lib/agents/agentCompletionMonitor'
import { registerAgentInput } from '../../lib/agents/agentInputRegistry'
import {
  looksLikeChoicePrompt,
  PaneHiddenError,
  pasteAndSubmit,
  readLiveScreen,
  readRecentLines,
  TerminalPromptOpenError,
} from '../../lib/agents/agentPromptDelivery'
import { shortSessionId } from '../../lib/sessions/claudeSessionTracking'
import { registerSessionClaim, releaseSessionClaim } from '../../lib/sessions/sessionDiscovery'
import { saveSession } from '../../lib/sessions/sessionResume'
import { recordAppEvent, writePty } from '../../lib/tauri'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { writePtyChunked } from './terminalWrite'
import type { XtermSessionScope } from './xtermSession.types'

export type XtermSessionIdentity = {
  persistAttachedSession: () => void
  adoptSession: (nextSessionId: string) => void
  recordSessionDrop: (reason: string, droppedSessionId: string | undefined) => void
  registerAgentInputFor: (id: string) => void
}

/** Keeps the pane's conversation saved and claimed, and registers how plugins submit to it. */
export function createXtermSessionIdentity(scope: XtermSessionScope): XtermSessionIdentity {
  const { command, cwd, readOnly, sessionPersistenceKey } = scope.params
  const { terminal, state, emitSessionId, isPanelVisibleRef } = scope
  const persistAttachedSession = () => {
    if (state.disposed || !command || readOnly) return
    saveSession(sessionPersistenceKey, {
      sessionId: state.attachedPtyId,
      claudeSessionId: command === 'claude' ? state.attachedSessionId : undefined,
      codexSessionId: command === 'codex' ? state.attachedSessionId : undefined,
      opencodeSessionId: command === 'opencode' ? state.attachedSessionId : undefined,
      antigravitySessionId: command === 'antigravity' ? state.attachedSessionId : undefined,
      cwd: cwd ?? '',
      agent: command,
      timestamp: Date.now(),
    })
  }
  const adoptSession = (nextSessionId: string) => {
    if (state.disposed || !command || readOnly || nextSessionId === state.attachedSessionId) return
    state.attachedSessionId = nextSessionId
    if (cwd) {
      releaseSessionClaim(sessionPersistenceKey)
      releaseSessionClaim(state.attachedPtyId)
      registerSessionClaim(command, cwd, nextSessionId, sessionPersistenceKey)
      registerSessionClaim(command, cwd, nextSessionId, state.attachedPtyId)
    }
    persistAttachedSession()
    emitSessionId?.(nextSessionId)
  }
  const recordSessionDrop = (reason: string, droppedSessionId: string | undefined) => {
    void recordAppEvent(
      'session.drop',
      `agent=${command} reason=${reason} id=${shortSessionId(droppedSessionId)}`,
    )
  }
  // Plugins submit through this, never raw writes: it knows the paste mode and arms the monitor.
  const registerAgentInputFor = (id: string) => {
    if (state.disposed) return
    state.unregisterAgentInput?.()
    state.unregisterAgentInput = registerAgentInput(id, {
      submit: async (text) => {
        const refuseOnChoiceMenu = () => {
          if (!isPanelVisibleRef.current) throw new PaneHiddenError()
          if (looksLikeChoicePrompt(readLiveScreen(terminal.buffer.active, terminal.rows))) {
            throw new TerminalPromptOpenError()
          }
        }
        refuseOnChoiceMenu()
        useTerminalsStore.getState().recordIo(id)
        await pasteAndSubmit(text, {
          writeChunked: (value) => writePtyChunked(id, value, terminal.modes.bracketedPasteMode),
          write: (data) => writePty(id, data),
          sleep: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
          beforeEnter: () => {
            refuseOnChoiceMenu()
            armAgentSubmit(id, text)
          },
        })
      },
      interrupt: () => writePty(id, ''),
      readScreen: (lines) => readRecentLines(terminal.buffer.active, lines),
    })
  }
  return { persistAttachedSession, adoptSession, recordSessionDrop, registerAgentInputFor }
}
