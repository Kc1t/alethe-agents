import { WebglAddon } from '@xterm/addon-webgl'
import type { Terminal } from '@xterm/xterm'

export const MAX_WEBGL_TERMINALS = 8
/**
 * How long a terminal that left the screen keeps its context. A quick tab switch back then costs
 * nothing, where releasing at once would rebuild the shaders and the glyph atlas.
 */
export const WEBGL_RELEASE_DELAY_MS = 3000
/** A lost context is tried again once, after this, before the terminal stays on the DOM renderer. */
export const WEBGL_RETRY_AFTER_LOSS_MS = 1000

export type TerminalWebglRenderer = {
  setActive: (active: boolean) => void
  dispose: () => void
}

type Slot = {
  /** Loads the addon if this terminal still wants it. */
  attach: () => void
}

let activeWebglTerminals = 0
/** On-screen terminals that found every slot taken, in the order they asked. */
const waiting = new Set<Slot>()
/** Off-screen terminals still holding a context until their release delay runs out. */
const lingering = new Set<() => void>()

export function activeWebglTerminalCount() {
  return activeWebglTerminals
}

export function waitingWebglTerminalCount() {
  return waiting.size
}

/** Hands freed slots to the terminals that waited longest. */
function grantWaiting() {
  for (const slot of waiting) {
    if (activeWebglTerminals >= MAX_WEBGL_TERMINALS) return
    waiting.delete(slot)
    slot.attach()
  }
}

/**
 * Gives a terminal the WebGL renderer while it is on screen. Only `MAX_WEBGL_TERMINALS` hold a
 * context at once; the rest wait in line on the DOM renderer and take a slot as soon as one frees.
 * A terminal that leaves the screen keeps its context for a short while, unless one on screen is
 * waiting for it.
 */
export function createTerminalWebglRenderer(terminal: Terminal): TerminalWebglRenderer {
  let addon: WebglAddon | null = null
  let active = false
  let disposed = false
  let failed = false
  let retriedAfterLoss = false
  let releaseTimer: ReturnType<typeof setTimeout> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null

  const stopLingering = () => {
    if (releaseTimer === null) return
    clearTimeout(releaseTimer)
    releaseTimer = null
    lingering.delete(release)
  }

  const clearRetryTimer = () => {
    if (retryTimer === null) return
    clearTimeout(retryTimer)
    retryTimer = null
  }

  function release() {
    stopLingering()
    if (!addon) return
    const current = addon
    addon = null
    activeWebglTerminals -= 1
    current.dispose()
    grantWaiting()
  }

  const slot: Slot = {
    attach: () => {
      if (addon || disposed || failed || !active) return
      const candidate = new WebglAddon()
      try {
        terminal.loadAddon(candidate)
      } catch (error) {
        candidate.dispose()
        failed = true
        if (import.meta.env.DEV) console.warn('[Alethe][xterm] WebGL unavailable, using DOM', error)
        return
      }
      addon = candidate
      activeWebglTerminals += 1
      candidate.onContextLoss(() => {
        if (addon !== candidate) return
        release()
        if (retriedAfterLoss) {
          failed = true
          return
        }
        retriedAfterLoss = true
        retryTimer = setTimeout(() => {
          retryTimer = null
          request()
        }, WEBGL_RETRY_AFTER_LOSS_MS)
      })
    },
  }

  function request() {
    if (addon || disposed || failed || !active) return
    if (activeWebglTerminals < MAX_WEBGL_TERMINALS) {
      slot.attach()
      return
    }
    waiting.add(slot)
    // A terminal that already left the screen gives its slot up early for this one.
    const [oldest] = lingering
    oldest?.()
  }

  const show = () => {
    active = true
    stopLingering()
    request()
  }

  const hide = () => {
    active = false
    waiting.delete(slot)
    clearRetryTimer()
    if (!addon || releaseTimer !== null) return
    if (waiting.size > 0) {
      release()
      return
    }
    releaseTimer = setTimeout(release, WEBGL_RELEASE_DELAY_MS)
    lingering.add(release)
  }

  return {
    setActive: (next) => (next ? show() : hide()),
    dispose: () => {
      disposed = true
      active = false
      waiting.delete(slot)
      clearRetryTimer()
      release()
    },
  }
}
