import { isAntigravityDelta } from '../lib/chat/chatStream'
import type { ChatAgent } from '../lib/types'

/** Longest a queued stream change waits when the window draws no frames (hidden or minimized). */
export const STREAM_FLUSH_MAX_WAIT_MS = 100

export type ConversationChange<C, L> = (conv: C, live: L) => { conv: C; live: L }

export type StreamQueue<C, L> = {
  /** Queues a change for the next frame; changes keep their order. */
  push: (id: string, change: ConversationChange<C, L>) => void
  /** Applies whatever is queued for `id` now. */
  flush: (id: string) => void
  /** Applies a change at once, after whatever is queued for the same conversation. */
  update: (id: string, change: ConversationChange<C, L>) => void
}

type Scheduler = (run: () => void) => void

const nextFrame: Scheduler = (run) => {
  let done = false
  const once = () => {
    if (done) return
    done = true
    window.clearTimeout(timer)
    run()
  }
  const timer = window.setTimeout(once, STREAM_FLUSH_MAX_WAIT_MS)
  if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(once)
}

/** Chains changes so they apply in order as a single one. */
export function composeChanges<C, L>(
  changes: ConversationChange<C, L>[],
): ConversationChange<C, L> {
  return (conv, live) =>
    changes.reduce((current, change) => change(current.conv, current.live), { conv, live })
}

/**
 * Coalesces the per-token stream events of a chat into one store update per frame, so a fast
 * stream re-renders the chat about 60 times a second at most instead of once per token. The
 * final state is the same: every change runs, in order.
 */
export function createStreamQueue<C, L>(
  apply: (id: string, change: ConversationChange<C, L>) => void,
  schedule: Scheduler = nextFrame,
): StreamQueue<C, L> {
  const pending = new Map<string, ConversationChange<C, L>[]>()
  const flush = (id: string) => {
    const changes = pending.get(id)
    if (!changes) return
    pending.delete(id)
    apply(id, composeChanges(changes))
  }
  const push = (id: string, change: ConversationChange<C, L>) => {
    const changes = pending.get(id)
    if (changes) {
      changes.push(change)
      return
    }
    pending.set(id, [change])
    schedule(() => flush(id))
  }
  const update = (id: string, change: ConversationChange<C, L>) => {
    flush(id)
    apply(id, change)
  }
  return { push, flush, update }
}

/** True for the events that only add a few characters to a reply being streamed. */
export function isStreamDelta(agent: ChatAgent, event: Record<string, unknown>): boolean {
  if (agent === 'claude') return event.type === 'stream_event'
  if (agent === 'antigravity') return isAntigravityDelta(event)
  const method = event.method
  return typeof method === 'string' && event.id === undefined && /(?:\/delta|Delta)$/.test(method)
}
