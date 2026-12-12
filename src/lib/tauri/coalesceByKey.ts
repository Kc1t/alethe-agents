/**
 * Shares one in-flight request per key, so callers that poll the same resource (for example
 * `git status` from the file explorer and the git panel every few seconds) never stack
 * requests when the machine is slow. A caller joins an in-flight request only when no write
 * finished since that request started: `invalidate()` marks such a write, and the next caller
 * then starts a fresh request instead of reading state from before the write.
 */
export type KeyedCoalescer<T> = {
  run: (key: string, start: () => Promise<T>) => Promise<T>
  invalidate: () => void
  inFlight: () => number
}

export function createKeyedCoalescer<T>(): KeyedCoalescer<T> {
  const pending = new Map<string, { generation: number; promise: Promise<T> }>()
  let generation = 0

  return {
    run(key, start) {
      const current = pending.get(key)
      if (current && current.generation === generation) return current.promise
      const entry = { generation, promise: start() }
      pending.set(key, entry)
      const clear = () => {
        if (pending.get(key) === entry) pending.delete(key)
      }
      entry.promise.then(clear, clear)
      return entry.promise
    },
    invalidate() {
      generation += 1
    },
    inFlight: () => pending.size,
  }
}
