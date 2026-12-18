import { attachPty, listenPtyActivity, listenPtyData, resumePtyOutput } from '../../lib/tauri'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { createHiddenPaneRelease, type HiddenPaneRelease } from './hiddenPaneRelease'
import { resetTerminalModes } from './terminalModes'
import { captureViewportAnchor, restoreViewportAnchor } from './terminalViewport'
import { writeReplayAtOnce } from './terminalWrite'
import type { XtermOutputQueue } from './xtermSession.output'
import type { XtermPanelSync, XtermSessionScope } from './xtermSession.types'

export type XtermStreamSync = {
  paneRelease: HiddenPaneRelease
  panelSync: XtermPanelSync
  registerPtyStreamListeners: (
    id: string,
    inspectChunk?: (chunk: string) => void,
  ) => Promise<boolean>
}

/** Keeps the screen in step with the PTY stream, including while the pane is hidden. */
export function createXtermStreamSync(
  scope: XtermSessionScope,
  output: Pick<XtermOutputQueue, 'queueTerminalWrite' | 'afterQueuedWrites'>,
): XtermStreamSync {
  const { ptyIdRef } = scope.params
  const { terminal, state, isPanelVisibleRef } = scope
  const { queueTerminalWrite, afterQueuedWrites } = output
  let resyncCaptureRef: string[] | null = null
  let heldLiveOutput: string[] | null = null

  // Rebuild the terminal screen from the backend replay.

  const doResync = async () => {
    const id = ptyIdRef.current
    if (!id || state.disposed) return
    const arrivedDuringReplay: string[] = []
    try {
      const anchor = captureViewportAnchor(terminal)
      resyncCaptureRef = arrivedDuringReplay
      const replay = await attachPty(id)
      if (state.disposed) return
      terminal.reset()
      state.pendingWrites = []
      state.pendingWriteLength = 0
      // ADR-014: hold live output until replay parsing finishes, then restore after both drain.
      if (replay) await writeReplayAtOnce(terminal, replay, () => {})
      resyncCaptureRef = null
      if (state.disposed) return
      for (const chunk of arrivedDuringReplay) queueTerminalWrite(chunk)
      afterQueuedWrites(() => {
        const restore = () => restoreViewportAnchor(terminal, anchor)
        if (useTerminalsStore.getState().byPtyId[id]?.alive === false) {
          resetTerminalModes(terminal, restore)
          return
        }
        restore()
      })
    } catch {
      resyncCaptureRef = null
      if (state.disposed) return
      for (const chunk of arrivedDuringReplay) queueTerminalWrite(chunk)
    }
  }
  const paneRelease = createHiddenPaneRelease(!isPanelVisibleRef.current, () => {
    terminal.reset()
    state.pendingWrites = []
    state.pendingWriteLength = 0
  })
  const catchUpHiddenOutput = async (): Promise<boolean> => {
    const released = paneRelease.shown()
    const id = ptyIdRef.current
    if (!id || state.disposed) return true
    if (released) {
      await resumePtyOutput(id).catch(() => null)
      return doResync().then(() => true)
    }
    const held: string[] = []
    heldLiveOutput = held
    const missed = await resumePtyOutput(id).catch(() => null)
    heldLiveOutput = null
    if (state.disposed) return true
    if (missed) queueTerminalWrite(missed)
    for (const chunk of held) queueTerminalWrite(chunk)
    afterQueuedWrites(() => {
      if (useTerminalsStore.getState().byPtyId[id]?.alive === false) {
        resetTerminalModes(terminal)
      }
    })
    return missed !== null
  }
  const panelSync = { catchUp: catchUpHiddenOutput, resync: doResync, hidden: paneRelease.hidden }

  // Separate rendered data from lightweight activity updates.

  const registerPtyStreamListeners = async (
    id: string,
    inspectChunk?: (chunk: string) => void,
  ): Promise<boolean> => {
    const dataUnlisten = await listenPtyData(id, (chunk) => {
      useTerminalsStore.getState().recordIo(id)
      if (resyncCaptureRef) resyncCaptureRef.push(chunk)
      else if (heldLiveOutput) heldLiveOutput.push(chunk)
      else queueTerminalWrite(chunk)
      state.completionMonitor?.handleOutput(chunk)
      inspectChunk?.(chunk)
    })
    if (state.disposed) {
      dataUnlisten()
      return false
    }
    state.unlistenData = dataUnlisten

    const activityUnlisten = await listenPtyActivity(id, (chunk) => {
      useTerminalsStore.getState().recordIo(id)
      state.completionMonitor?.handleOutput(chunk)
      inspectChunk?.(chunk)
    })
    if (state.disposed) {
      activityUnlisten()
      return false
    }
    state.unlistenActivity = activityUnlisten
    return true
  }
  return { paneRelease, panelSync, registerPtyStreamListeners }
}
