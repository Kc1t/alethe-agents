import { registerTerminalOutput, type TerminalOutputRegistration } from './terminalOutputScheduler'
import { trimPendingWrites } from './terminalWrite'
import type { XtermSessionScope } from './xtermSession.types'

export type XtermOutputQueue = {
  outputRegistration: TerminalOutputRegistration
  queueTerminalWrite: (chunk: string) => void
  afterQueuedWrites: (then: () => void) => void
  queueTerminalWriteAndWait: (chunk: string) => Promise<void>
}

/** Queues PTY output for the shared output scheduler and tells when it has been parsed. */
export function createXtermOutputQueue(scope: XtermSessionScope): XtermOutputQueue {
  const { command } = scope.params
  const { container, terminal, state, isPanelOnScreenRef } = scope
  // Output from every terminal goes through one scheduler that shares the frame budget and
  // steps aside while the user scrolls, clicks or types.
  const drainPendingWrite = (budget: number): number => {
    if (state.disposed || state.pendingWriteLength === 0) return 0
    let output = ''
    let left = budget
    while (left > 0 && state.pendingWrites.length > 0) {
      const head = state.pendingWrites[0]
      const take = Math.min(left, head.length)
      output += head.slice(0, take)
      left -= take
      state.pendingWriteLength -= take
      if (take === head.length) state.pendingWrites.shift()
      else state.pendingWrites[0] = head.slice(take)
    }
    if (!output) return 0
    try {
      const isLastQueuedWrite = state.pendingWriteLength === 0
      terminal.write(
        output,
        isLastQueuedWrite
          ? () => {
              if (state.disposed || state.pendingWriteLength > 0) return
              const resolvers = state.pendingWriteDrainResolvers
              state.pendingWriteDrainResolvers = []
              resolvers.forEach((resolve) => resolve())
            }
          : undefined,
      )
    } catch {
      /* The terminal may have been disposed before the queued write. */
    }
    return output.length
  }

  const outputRegistration = registerTerminalOutput({
    pending: () => (state.disposed ? 0 : state.pendingWriteLength),
    drain: drainPendingWrite,
    priority: () =>
      container.contains(document.activeElement) ? 2 : isPanelOnScreenRef.current ? 1 : 0,
    label: () => command || 'shell',
  })
  const scheduleFlush = outputRegistration.schedule

  const queueTerminalWrite = (chunk: string) => {
    if (!chunk) return
    state.pendingWrites.push(chunk)
    state.pendingWriteLength += chunk.length
    state.pendingWriteLength = trimPendingWrites(
      state.pendingWrites,
      state.pendingWriteLength,
    ).length
    scheduleFlush()
  }

  // Wait until queued output is parsed before checking the modes it left behind.
  const afterQueuedWrites = (then: () => void) => {
    const parsed = () => {
      if (state.disposed) return
      try {
        terminal.write('', then)
      } catch {
        /* The terminal may have been disposed meanwhile. */
      }
    }
    if (state.pendingWriteLength === 0) parsed()
    else state.pendingWriteDrainResolvers.push(parsed)
  }

  const queueTerminalWriteAndWait = (chunk: string): Promise<void> => {
    if (!chunk) return Promise.resolve()
    return new Promise((resolve) => {
      state.pendingWriteDrainResolvers.push(resolve)
      queueTerminalWrite(chunk)
    })
  }
  return { outputRegistration, queueTerminalWrite, afterQueuedWrites, queueTerminalWriteAndWait }
}
