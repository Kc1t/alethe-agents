/**
 * One scheduler feeds PTY output to every terminal, so the panes share a single frame budget.
 *
 * Each terminal used to drain up to 16 KB per frame on its own. Four busy panes then asked for
 * 64 KB of parsing every frame, and on a loaded machine that parsing alone outlasted the frame:
 * scrolling, clicks and tab switches waited behind it while the rest of the PC stayed usable.
 * Here the panes split one budget, the budget shrinks while frames run late, and output steps
 * aside for a moment whenever the user scrolls, clicks or types, the way a native terminal keeps
 * input ahead of drawing.
 */

/** The most one terminal hands to xterm in one write. xterm parses a write without pausing. */
export const OUTPUT_SINK_FRAME_MAX = 16 * 1024
/** Shared budget limits per frame, across every terminal. */
export const OUTPUT_FRAME_BUDGET_MIN = 4 * 1024
export const OUTPUT_FRAME_BUDGET_MAX = 64 * 1024
export const OUTPUT_FRAME_BUDGET_START = 48 * 1024
/** A frame slower than this means the page is not keeping up, so the budget halves. */
export const OUTPUT_SLOW_FRAME_MS = 50
/** A frame faster than this leaves room, so the budget grows back by one step. */
export const OUTPUT_FAST_FRAME_MS = 25
export const OUTPUT_BUDGET_STEP = 8 * 1024
/** After a scroll, click or key, output runs at the minimum budget for this long. */
export const OUTPUT_INPUT_GRACE_MS = 120
/**
 * The WebView stops handing out frames while its window is occluded or the machine is
 * saturated. A timer races the frame so queued output never stalls waiting for one.
 */
export const OUTPUT_FALLBACK_MS = 250
/** Window over which each terminal's output rate is measured. */
export const OUTPUT_RATE_WINDOW_MS = 1000

export type TerminalOutputSink = {
  /** Characters still waiting to be written. */
  pending: () => number
  /** Writes at most `budget` characters to the terminal and returns how many it wrote. */
  drain: (budget: number) => number
  /**
   * Higher goes first: the terminal the user is working in, then the ones on screen, then panes
   * kept alive out of sight. Equal ones take turns.
   */
  priority?: () => number
  /** Short name shown when this terminal is the one flooding the interface. */
  label?: () => string
}

export type TerminalOutputRegistration = {
  /** Asks for a flush; call it after queueing output. */
  schedule: () => void
  dispose: () => void
}

export type TerminalOutputRate = { label: string; charsPerSecond: number }

export type OutputSchedulerHost = {
  requestFrame: (callback: (time: number) => void) => number
  cancelFrame: (handle: number) => void
  setTimer: (callback: () => void, ms: number) => number
  clearTimer: (handle: number) => void
  now: () => number
  /** True when the browser already holds an input event for this page. */
  inputPending?: () => boolean
}

type SinkState = {
  sink: TerminalOutputSink
  windowStart: number
  windowChars: number
  lastRate: number
}

export function createTerminalOutputScheduler(host: OutputSchedulerHost) {
  const sinks: SinkState[] = []
  let frame: number | null = null
  let fallback: number | null = null
  let budget = OUTPUT_FRAME_BUDGET_START
  let lastFrameAt: number | null = null
  let lastInputAt = Number.NEGATIVE_INFINITY
  let rotation = 0

  const hasPending = () => sinks.some((state) => state.sink.pending() > 0)

  const cancel = () => {
    if (frame !== null) host.cancelFrame(frame)
    if (fallback !== null) host.clearTimer(fallback)
    frame = null
    fallback = null
  }

  const adaptBudget = (frameAt: number) => {
    if (lastFrameAt !== null) {
      const interval = frameAt - lastFrameAt
      if (interval > OUTPUT_SLOW_FRAME_MS) {
        budget = Math.max(OUTPUT_FRAME_BUDGET_MIN, Math.floor(budget / 2))
      } else if (interval < OUTPUT_FAST_FRAME_MS) {
        budget = Math.min(OUTPUT_FRAME_BUDGET_MAX, budget + OUTPUT_BUDGET_STEP)
      }
    }
    lastFrameAt = frameAt
  }

  const record = (state: SinkState, chars: number, at: number) => {
    if (at - state.windowStart >= OUTPUT_RATE_WINDOW_MS) {
      const elapsed = at - state.windowStart
      state.lastRate = elapsed > 0 ? (state.windowChars * 1000) / elapsed : 0
      state.windowStart = at
      state.windowChars = 0
    }
    state.windowChars += chars
  }

  const flush = (fromFrame: boolean, frameAt: number) => {
    cancel()
    const now = host.now()
    if (fromFrame) adaptBudget(frameAt)
    else lastFrameAt = null

    const waiting = sinks.filter((state) => state.sink.pending() > 0)
    if (waiting.length === 0) {
      lastFrameAt = null
      return
    }

    // Highest priority first; equal ones rotate so no pane is always last.
    const start = rotation % waiting.length
    rotation += 1
    const ordered = [...waiting.slice(start), ...waiting.slice(0, start)].sort(
      (a, b) => (b.sink.priority?.() ?? 0) - (a.sink.priority?.() ?? 0),
    )

    const userIsActing = now - lastInputAt < OUTPUT_INPUT_GRACE_MS
    let left = userIsActing ? OUTPUT_FRAME_BUDGET_MIN : budget
    let remaining = ordered.length
    let wroteAny = false
    for (const state of ordered) {
      if (left <= 0) break
      if (wroteAny && host.inputPending?.()) break
      const share = Math.max(1, Math.min(OUTPUT_SINK_FRAME_MAX, Math.ceil(left / remaining)))
      remaining -= 1
      const written = Math.max(0, state.sink.drain(share))
      if (written > 0) {
        wroteAny = true
        left -= written
        record(state, written, now)
      }
    }

    if (hasPending()) schedule()
    else lastFrameAt = null
  }

  const schedule = () => {
    if (frame === null) frame = host.requestFrame((time) => flush(true, time))
    if (fallback === null) fallback = host.setTimer(() => flush(false, 0), OUTPUT_FALLBACK_MS)
  }

  return {
    register(sink: TerminalOutputSink): TerminalOutputRegistration {
      const state: SinkState = { sink, windowStart: host.now(), windowChars: 0, lastRate: 0 }
      sinks.push(state)
      return {
        schedule,
        dispose: () => {
          const index = sinks.indexOf(state)
          if (index >= 0) sinks.splice(index, 1)
          if (sinks.length === 0 || !hasPending()) cancel()
        },
      }
    },
    /** Marks that the user just scrolled, clicked or typed. */
    noteInput() {
      lastInputAt = host.now()
    },
    /** The terminal that printed the most in the last second, if any printed at all. */
    busiest(): TerminalOutputRate | null {
      const now = host.now()
      let best: TerminalOutputRate | null = null
      for (const state of sinks) {
        // A window that ended long ago no longer describes what the terminal is doing.
        const age = now - state.windowStart
        const rate =
          age < OUTPUT_RATE_WINDOW_MS
            ? state.lastRate
            : age < 2 * OUTPUT_RATE_WINDOW_MS
              ? (state.windowChars * 1000) / age
              : 0
        if (rate <= 0 || (best && best.charsPerSecond >= rate)) continue
        best = { label: state.sink.label?.() ?? '', charsPerSecond: rate }
      }
      return best
    },
    budget: () => budget,
  }
}

function browserInputPending(): boolean {
  const scheduling = (
    navigator as Navigator & {
      scheduling?: { isInputPending?: (opts?: { includeContinuous?: boolean }) => boolean }
    }
  ).scheduling
  return scheduling?.isInputPending?.() ?? false
}

let shared: ReturnType<typeof createTerminalOutputScheduler> | null = null

function sharedScheduler() {
  if (shared) return shared
  const scheduler = createTerminalOutputScheduler({
    requestFrame: (callback) => window.requestAnimationFrame(callback),
    cancelFrame: (handle) => window.cancelAnimationFrame(handle),
    setTimer: (callback, ms) => window.setTimeout(callback, ms),
    clearTimer: (handle) => window.clearTimeout(handle),
    now: () => performance.now(),
    // Chromium only (WebView2); WebKitGTK relies on the input grace window alone.
    inputPending: browserInputPending,
  })
  const onInput = () => scheduler.noteInput()
  for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const) {
    window.addEventListener(type, onInput, { capture: true, passive: true })
  }
  shared = scheduler
  return scheduler
}

export function registerTerminalOutput(sink: TerminalOutputSink): TerminalOutputRegistration {
  return sharedScheduler().register(sink)
}

export function busiestTerminalOutput(): TerminalOutputRate | null {
  return shared?.busiest() ?? null
}
