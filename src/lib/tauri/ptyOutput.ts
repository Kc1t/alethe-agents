import { Channel, invoke } from '@tauri-apps/api/core'
import type { UnlistenFn } from '@tauri-apps/api/event'

/**
 * Live PTY output arrives on one `Channel` per PTY id instead of a `pty://data` event. The backend
 * sends raw bytes (or, for a small batch of whole UTF-8, a plain string), so escape codes are no
 * longer spelled out as JSON. Every listener of an id shares the channel and one streaming
 * decoder, which joins a character that the backend split between two batches.
 */

/**
 * The channel stays open this long after its last listener leaves. A pane that unmounts and mounts
 * again (a tab move, React's double mount in development) keeps it instead of reconnecting.
 */
export const PTY_OUTPUT_DISCONNECT_GRACE_MS = 1_000

type PtyOutputHandler = (text: string) => void
type PtyOutputMessage = ArrayBuffer | string

type Connection = {
  channel: Channel<PtyOutputMessage>
  ready: Promise<void>
  handlers: Set<PtyOutputHandler>
  decoder: TextDecoder
  closeTimer: ReturnType<typeof setTimeout> | null
}

const connections = new Map<string, Connection>()

function deliver(connection: Connection, message: PtyOutputMessage) {
  // A string only ever holds a batch that starts and ends on whole characters, so the decoder
  // has nothing pending when one arrives.
  const text =
    typeof message === 'string'
      ? message
      : connection.decoder.decode(new Uint8Array(message), { stream: true })
  if (!text) return
  for (const handler of [...connection.handlers]) {
    try {
      handler(text)
    } catch (error) {
      // One failing listener must not starve the others, as with separate event listeners.
      queueMicrotask(() => {
        throw error
      })
    }
  }
}

function connectionFor(id: string): Connection {
  const existing = connections.get(id)
  if (existing) {
    if (existing.closeTimer !== null) clearTimeout(existing.closeTimer)
    existing.closeTimer = null
    return existing
  }
  const channel = new Channel<PtyOutputMessage>()
  const connection: Connection = {
    channel,
    ready: Promise.resolve(),
    handlers: new Set(),
    decoder: new TextDecoder(),
    closeTimer: null,
  }
  channel.onmessage = (message) => deliver(connection, message)
  connection.ready = invoke<void>('connect_pty_output', { id, output: channel }).catch(
    (error: unknown) => {
      if (connections.get(id) === connection) connections.delete(id)
      throw error
    },
  )
  connections.set(id, connection)
  return connection
}

function scheduleClose(id: string, connection: Connection) {
  if (connection.handlers.size > 0 || connection.closeTimer !== null) return
  connection.closeTimer = setTimeout(() => {
    connection.closeTimer = null
    if (connection.handlers.size > 0 || connections.get(id) !== connection) return
    connections.delete(id)
    void invoke('disconnect_pty_output', { id, channelId: connection.channel.id }).catch(
      () => undefined,
    )
  }, PTY_OUTPUT_DISCONNECT_GRACE_MS)
}

/** Resolves once the backend sends this id's output to the page, like `listen` does for events. */
export async function listenPtyOutput(id: string, handler: PtyOutputHandler): Promise<UnlistenFn> {
  const connection = connectionFor(id)
  connection.handlers.add(handler)
  try {
    await connection.ready
  } catch (error) {
    connection.handlers.delete(handler)
    throw error
  }
  let listening = true
  return () => {
    if (!listening) return
    listening = false
    connection.handlers.delete(handler)
    scheduleClose(id, connection)
  }
}
