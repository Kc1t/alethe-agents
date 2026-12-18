/** Attaches one native listener and hands each payload to `emit`; resolves to its unlisten. */
export type AttachListener<T> = (emit: (payload: T) => void) => Promise<() => void>

/** A handler's registration: `ready` settles once the native listener is attached (or failed to). */
export type ListenerRegistration = { ready: Promise<void>; remove: () => void }

export type SharedListener<T> = {
  add: (handler: (payload: T) => void) => ListenerRegistration
  /** Number of handlers currently registered. */
  size: () => number
}

type Session = { ready: Promise<void>; stop: () => void }

/**
 * Fans one native event listener out to any number of handlers. The listener is attached when the
 * first handler joins and detached when the last one leaves, so N panes cost one listener instead
 * of N. A session detached while its attach is still in flight is unlistened the moment it
 * resolves, and never delivers to the handlers of a later session.
 */
export function createSharedListener<T>(attach: AttachListener<T>): SharedListener<T> {
  const handlers = new Set<(payload: T) => void>()
  let session: Session | null = null

  const start = (): Session => {
    let stopped = false
    let unlisten: (() => void) | null = null
    const ready = attach((payload) => {
      if (stopped) return
      for (const handler of [...handlers]) handler(payload)
    })
      .then((off) => {
        if (stopped) off()
        else unlisten = off
      })
      .catch(() => undefined)
    return {
      ready,
      stop: () => {
        stopped = true
        unlisten?.()
        unlisten = null
      },
    }
  }

  return {
    add: (handler) => {
      handlers.add(handler)
      session ??= start()
      const { ready } = session
      let removed = false
      return {
        ready,
        remove: () => {
          if (removed) return
          removed = true
          handlers.delete(handler)
          if (handlers.size > 0 || !session) return
          session.stop()
          session = null
        },
      }
    },
    size: () => handlers.size,
  }
}
