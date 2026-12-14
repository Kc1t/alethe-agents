/**
 * Schedules the scans that find the conversation a fresh OpenCode or Antigravity pane created.
 * Each scan runs the agent's CLI, so it backs off, waits while the pane is hidden, and stops after a
 * bounded number of tries. The conversation only appears once a prompt is sent, so a submitted line
 * in the pane starts a short burst of scans again.
 */

export const DISCOVERY_FAST_DELAY_MS = 3000
export const DISCOVERY_FAST_ATTEMPTS = 10
export const DISCOVERY_SLOW_DELAY_MS = 15000
export const DISCOVERY_SLOW_ATTEMPTS = 8
export const DISCOVERY_WAKE_ATTEMPTS = 5

export interface SessionDiscoveryPollingOptions {
  /** Runs one scan. Resolves true once the conversation is found (or the pane is gone). */
  check: () => Promise<boolean>
  /** Scans are skipped, without using up a try, while this is false. */
  isActive: () => boolean
}

export interface SessionDiscoveryPolling {
  /** Starts a short burst of scans again, unless the conversation was already found. */
  wake: () => void
  stop: () => void
}

function initialPlan(): number[] {
  return [
    ...Array<number>(DISCOVERY_FAST_ATTEMPTS).fill(DISCOVERY_FAST_DELAY_MS),
    ...Array<number>(DISCOVERY_SLOW_ATTEMPTS).fill(DISCOVERY_SLOW_DELAY_MS),
  ]
}

function wakePlan(): number[] {
  return Array<number>(DISCOVERY_WAKE_ATTEMPTS).fill(DISCOVERY_FAST_DELAY_MS)
}

export function startSessionDiscoveryPolling(
  options: SessionDiscoveryPollingOptions,
): SessionDiscoveryPolling {
  let plan = initialPlan()
  let next = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let inFlight = false
  let finished = false

  const schedule = () => {
    if (finished || inFlight || timer !== null || next >= plan.length) return
    timer = setTimeout(() => void tick(), plan[next])
  }

  const tick = async () => {
    timer = null
    if (finished) return
    if (!options.isActive()) {
      schedule()
      return
    }
    inFlight = true
    let found: boolean
    try {
      found = await options.check()
    } catch {
      found = false
    }
    inFlight = false
    if (finished) return
    if (found) {
      finished = true
      return
    }
    next += 1
    schedule()
  }

  schedule()

  return {
    wake: () => {
      if (finished) return
      plan = wakePlan()
      next = 0
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      schedule()
    },
    stop: () => {
      finished = true
      if (timer !== null) clearTimeout(timer)
      timer = null
    },
  }
}
