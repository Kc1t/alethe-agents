/** Messages waiting in a chat: sent when the turn ends, or handed to the running turn on request. */
import { interjectMessage, joinsRunningTurn } from '../lib/chat/chatInterject'
import type { ChatDeliver } from './chatStore.deliver'
import type { ChatEngine, ChatEngineCtx } from './chatStore.engine'
import { lastTurnStopped, liveOf } from './chatStore.helpers'
import { withoutKey } from './chatStore.records'
import { processes } from './chatStore.runtime'

type ChatQueueCtx = Pick<ChatEngineCtx, 'set' | 'get' | 'update'> &
  Pick<ChatEngine, 'deliverTurn' | 'claudeControl'> & { deliver: ChatDeliver }

type ChatQueue = Pick<ChatEngine, 'flushQueue' | 'sendQueuedNow'> & {
  /** Follows a handed message until Claude reads it; true when the event was that report. */
  onSteerEvent: (id: string, event: Record<string, unknown>) => boolean
  /** Whether Claude still has a handed message to read, so its turn goes on after a result. */
  hasSteering: (id: string) => boolean
}

export function createQueue({
  set,
  get,
  update,
  deliverTurn,
  deliver,
  claudeControl,
}: ChatQueueCtx): ChatQueue {
  const queueOf = (id: string) => get().queued[id] ?? []

  const hasSteering = (id: string) => queueOf(id).some((item) => Boolean(get().steering[item.id]))

  const unmark = (queuedId: string) =>
    set((state) => ({ steering: withoutKey(state.steering, queuedId) }))

  const take = (id: string, queuedId: string) => {
    const item = queueOf(id).find((entry) => entry.id === queuedId)
    set((state) => ({
      queued: {
        ...state.queued,
        [id]: (state.queued[id] ?? []).filter((entry) => entry.id !== queuedId),
      },
      steering: withoutKey(state.steering, queuedId),
    }))
    return item
  }

  const land = (id: string, queuedId: string) => {
    const item = take(id, queuedId)
    if (!item) return
    const at = Date.now()
    update(id, (conv, live) =>
      interjectMessage(conv, live, {
        role: 'user',
        id: `u-${at}`,
        text: item.text,
        at,
        attachments: item.attachments.length > 0 ? item.attachments : undefined,
      }),
    )
  }

  // Claude reads messages between steps; a long command moves to the background instead of holding it
  const freeTurn = (id: string) => void claudeControl(id, { subtype: 'background_tasks' })

  const flushQueue = (id: string, resume = false) => {
    // A process that ended will never read what it was handed, so those messages wait again
    if (!processes.has(id)) {
      for (const item of queueOf(id)) if (get().steering[item.id]) unmark(item.id)
    }
    const [first] = queueOf(id)
    if (!first || liveOf(get(), id).busy) return
    if (hasSteering(id)) return
    if (!resume && lastTurnStopped(get().conversations, id)) return
    take(id, first.id)
    void deliverTurn(id, first.text, first.attachments)
  }

  const sendQueuedNow = async (id: string, queuedId: string) => {
    const item = queueOf(id).find((entry) => entry.id === queuedId)
    const conv = get().conversations.find((entry) => entry.id === id)
    if (!item || !conv || get().steering[queuedId]) return
    const live = liveOf(get(), id)
    if (!live.busy) {
      take(id, queuedId)
      await deliverTurn(id, item.text, item.attachments)
      return
    }
    if (!processes.has(id) || !joinsRunningTurn(item.text)) return
    // The Agent Client Protocol has no way to add to a running prompt
    if (conv.agent === 'antigravity') return
    const steerTurnId = conv.agent === 'codex' ? live.turnId : undefined
    if (conv.agent === 'codex' && !steerTurnId) return
    const uuid = crypto.randomUUID()
    set((state) => ({ steering: { ...state.steering, [queuedId]: uuid } }))
    try {
      await deliver(conv, item.text, item.attachments, steerTurnId ? { steerTurnId } : { uuid })
      if (steerTurnId) land(id, queuedId)
      else freeTurn(id)
    } catch (error) {
      console.warn('[chat] message not taken by the running turn', error)
      unmark(queuedId)
      flushQueue(id)
    }
  }

  const onSteerEvent = (id: string, event: Record<string, unknown>) => {
    // A command registers a few seconds after it starts, so a request sent earlier missed it
    if (event.type === 'system' && event.subtype === 'task_started') {
      if (hasSteering(id)) freeTurn(id)
      return false
    }
    if (event.type !== 'user' || event.isReplay !== true) return false
    const item = queueOf(id).find((entry) => get().steering[entry.id] === event.uuid)
    if (!item) return false
    land(id, item.id)
    return true
  }

  return { flushQueue, sendQueuedNow, onSteerEvent, hasSteering }
}
