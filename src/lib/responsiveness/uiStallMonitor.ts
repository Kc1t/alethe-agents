/**
 * Notices when the interface thread stops answering, so the app can say it was slow and why.
 *
 * A timer that should fire every `UI_STALL_TICK_MS` fires late whenever the thread was busy. A
 * delay past `UI_STALL_MIN_MS` is a stall the user felt: a scroll or a tab switch that did not
 * happen. Each stall keeps the terminal that was printing the most at that moment, which tells a
 * flood of terminal output apart from a machine that is out of CPU for everything.
 */
import type { TerminalOutputRate } from '../../components/XTermView/terminalOutputScheduler'

export const UI_STALL_TICK_MS = 200
export const UI_STALL_MIN_MS = 400
/** Longer than this is the machine sleeping, not the interface stalling. */
export const UI_STALL_MAX_MS = 60_000
/** How long the last stall stays reported after the interface recovers. */
export const UI_STALL_SHOW_MS = 15_000
/** A terminal printing at least this much is the likely cause of a stall. */
export const UI_STALL_FLOOD_CHARS_PER_SECOND = 200_000

export type UiStall = {
  at: number
  durationMs: number
  /** The terminal printing the most when the stall ended, when one was flooding the interface. */
  flooding: TerminalOutputRate | null
}

export type UiStallHost = {
  now: () => number
  setInterval: (callback: () => void, ms: number) => number
  clearInterval: (handle: number) => void
  /** A hidden window has its timers slowed down on purpose; that is not a stall. */
  isHidden: () => boolean
  busiest: () => TerminalOutputRate | null
}

export function createUiStallMonitor(host: UiStallHost) {
  let last: UiStall | null = null
  let lastTickAt = 0
  let interval: number | null = null
  let wasHidden = false
  const listeners = new Set<() => void>()

  const tick = () => {
    const now = host.now()
    const late = now - lastTickAt - UI_STALL_TICK_MS
    lastTickAt = now
    // The first tick after the window comes back still carries the throttled delay.
    const hiddenSpan = wasHidden
    wasHidden = host.isHidden()
    if (wasHidden || hiddenSpan) return
    if (late < UI_STALL_MIN_MS || late > UI_STALL_MAX_MS) return
    const busiest = host.busiest()
    last = {
      at: now,
      durationMs: Math.round(late),
      flooding:
        busiest && busiest.charsPerSecond >= UI_STALL_FLOOD_CHARS_PER_SECOND ? busiest : null,
    }
    listeners.forEach((listener) => listener())
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (interval === null) {
        lastTickAt = host.now()
        interval = host.setInterval(tick, UI_STALL_TICK_MS)
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && interval !== null) {
          host.clearInterval(interval)
          interval = null
        }
      }
    },
    /** The last stall, while it is recent enough to report. */
    current(): UiStall | null {
      if (!last || host.now() - last.at > UI_STALL_SHOW_MS) return null
      return last
    },
  }
}
