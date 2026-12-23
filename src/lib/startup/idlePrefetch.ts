/** How long after the call the first chunk is requested, so startup work goes first. */
export const PREFETCH_START_DELAY_MS = 2000
/** Longest wait for an idle moment before a chunk is requested anyway. */
export const PREFETCH_IDLE_TIMEOUT_MS = 3000
/** Wait used where the web view has no `requestIdleCallback` (WebKitGTK). */
const PREFETCH_FALLBACK_GAP_MS = 250

type ChunkLoader = () => Promise<unknown>

function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const handle = window.requestIdleCallback(run, { timeout: PREFETCH_IDLE_TIMEOUT_MS })
    return () => window.cancelIdleCallback(handle)
  }
  const timer = window.setTimeout(run, PREFETCH_FALLBACK_GAP_MS)
  return () => window.clearTimeout(timer)
}

/**
 * Downloads and parses lazily loaded chunks one at a time in idle moments, so the first click on
 * a view, pane or modal does not wait for its code. A failed chunk is skipped: its own lazy import
 * tries again when it is opened. Returns a function that stops the remaining fetches.
 */
export function prefetchWhenIdle(loaders: readonly ChunkLoader[]): () => void {
  let stopped = false
  let cancel = () => {}
  const next = (index: number) => {
    if (stopped || index >= loaders.length) return
    cancel = whenIdle(() => {
      void loaders[index]()
        .catch(() => undefined)
        .then(() => next(index + 1))
    })
  }
  const start = window.setTimeout(() => next(0), PREFETCH_START_DELAY_MS)
  return () => {
    stopped = true
    window.clearTimeout(start)
    cancel()
  }
}
