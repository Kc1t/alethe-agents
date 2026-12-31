import { WebglAddon } from '@xterm/addon-webgl'
import type { Terminal } from '@xterm/xterm'

import { hasDmabufRenderer, isLinux } from '../../lib/platform/platform'

export const MAX_WEBGL_TERMINALS = 8
/**
 * How long a terminal that left the screen keeps its context. A quick tab switch back then costs
 * nothing, where releasing at once would rebuild the shaders and the glyph atlas.
 */
export const WEBGL_RELEASE_DELAY_MS = 3000
/**
 * Waits before each new try after a lost context. WebView2 drops every context at once when the
 * display sleeps, the session locks or the GPU driver resets, so one retry is not enough.
 */
export const WEBGL_RETRY_DELAYS_MS = [1000, 5000, 30_000] as const
/** A context that lived this long starts the retry schedule over when it is lost. */
export const WEBGL_STABLE_AFTER_MS = 30_000
/** Load failures (WebGL missing, not a lost context) after which a terminal stops trying. */
export const WEBGL_MAX_LOAD_FAILURES = 3
export const GLYPH_ATLAS_REBUILD_DELAY_MS = 500
export const RETURN_REBUILD_COOLDOWN_MS = 2 * 60_000

export type TerminalWebglRenderer = {
  setActive: (active: boolean) => void
  dispose: () => void
}

type Slot = {
  /** Loads the addon if this terminal still wants it. */
  attach: () => void
}

let activeWebglTerminals = 0
/** Terminals that gave up on WebGL; each entry clears its failure and asks for a slot again. */
const failedRenderers = new Set<() => void>()
let windowListenersInstalled = false
/** On-screen terminals that found every slot taken, in the order they asked. */
const waiting = new Set<Slot>()
/** Off-screen terminals still holding a context until their release delay runs out. */
const lingering = new Set<() => void>()
const webglTerminals = new Set<Terminal>()
const watchedAtlasCanvases = new WeakSet<HTMLCanvasElement>()
let atlasRebuildTimer: ReturnType<typeof setTimeout> | null = null
let lastAtlasRebuildAt = 0

export function activeWebglTerminalCount() {
  return activeWebglTerminals
}

export function waitingWebglTerminalCount() {
  return waiting.size
}

/**
 * Gives terminals that fell back to the DOM renderer another try at WebGL. Runs when the window
 * gets focus or becomes visible again, which is when a GPU that dropped its contexts is back.
 */
export function retryFailedWebglRenderers(): void {
  for (const revive of [...failedRenderers]) revive()
}

// xterm shares one glyph atlas per font and theme, so every terminal drawing from it must redraw
export function rebuildGlyphAtlases(): void {
  lastAtlasRebuildAt = Date.now()
  for (const terminal of webglTerminals) {
    try {
      terminal.clearTextureAtlas()
    } catch (error) {
      if (import.meta.env.DEV) console.warn('[Alethe][xterm] glyph atlas rebuild failed', error)
    }
  }
}

function scheduleAtlasRebuild(): void {
  if (webglTerminals.size === 0) return
  if (atlasRebuildTimer !== null) clearTimeout(atlasRebuildTimer)
  atlasRebuildTimer = setTimeout(() => {
    atlasRebuildTimer = null
    rebuildGlyphAtlases()
  }, GLYPH_ATLAS_REBUILD_DELAY_MS)
}

// Atlas pages are GPU-backed 2D canvases that come back blank after a GPU reset
function watchAtlasCanvas(canvas: HTMLCanvasElement | undefined): void {
  if (!canvas || watchedAtlasCanvases.has(canvas)) return
  watchedAtlasCanvases.add(canvas)
  canvas.addEventListener('contextrestored', scheduleAtlasRebuild)
}

// A sleep can wipe GPU textures without firing any context event, so returning to the app redraws
function handleWindowReturn(): void {
  retryFailedWebglRenderers()
  if (Date.now() - lastAtlasRebuildAt >= RETURN_REBUILD_COOLDOWN_MS) scheduleAtlasRebuild()
}

function installWindowListeners(): void {
  if (windowListenersInstalled || typeof window === 'undefined') return
  windowListenersInstalled = true
  window.addEventListener('focus', handleWindowReturn)
  document.addEventListener('resume', handleWindowReturn)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') handleWindowReturn()
  })
}

function trackWebglTerminal(terminal: Terminal, attached: boolean): void {
  if (attached) {
    webglTerminals.add(terminal)
    installWindowListeners()
    return
  }
  webglTerminals.delete(terminal)
  if (webglTerminals.size > 0 || atlasRebuildTimer === null) return
  clearTimeout(atlasRebuildTimer)
  atlasRebuildTimer = null
}

function terminalCanvases(terminal: Terminal): HTMLCanvasElement[] {
  return Array.from(terminal.element?.querySelectorAll('canvas') ?? [])
}

// addon-webgl 0.18 drops its canvas on dispose but leaves the GPU context for GC to reclaim
function loseWebglContext(canvas: HTMLCanvasElement): void {
  canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext()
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
  // Without DMABUF (see webview_rendering.rs), each WebGL frame is read back by the CPU.
  if (isLinux() && !hasDmabufRenderer()) return { setActive() {}, dispose() {} }

  let addon: WebglAddon | null = null
  let addonCanvases: HTMLCanvasElement[] = []
  let active = false
  let disposed = false
  let failed = false
  let lossCount = 0
  let loadFailures = 0
  let recovering = false
  let attachedAt = 0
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

  const revive = () => {
    failedRenderers.delete(revive)
    if (disposed) return
    failed = false
    lossCount = 0
    request()
  }

  const fail = () => {
    failed = true
    if (loadFailures >= WEBGL_MAX_LOAD_FAILURES) return
    failedRenderers.add(revive)
    installWindowListeners()
  }

  function release() {
    stopLingering()
    if (!addon) return
    const current = addon
    const canvases = addonCanvases
    addon = null
    addonCanvases = []
    activeWebglTerminals -= 1
    trackWebglTerminal(terminal, false)
    current.dispose()
    canvases.forEach(loseWebglContext)
    grantWaiting()
  }

  const slot: Slot = {
    attach: () => {
      if (addon || disposed || failed || !active) return
      const candidate = new WebglAddon()
      const canvasesBefore = new Set(terminalCanvases(terminal))
      try {
        terminal.loadAddon(candidate)
      } catch (error) {
        candidate.dispose()
        loadFailures += 1
        fail()
        if (import.meta.env.DEV) console.warn('[Alethe][xterm] WebGL unavailable, using DOM', error)
        return
      }
      addon = candidate
      attachedAt = Date.now()
      addonCanvases = terminalCanvases(terminal).filter((canvas) => !canvasesBefore.has(canvas))
      activeWebglTerminals += 1
      trackWebglTerminal(terminal, true)
      watchAtlasCanvas(candidate.textureAtlas)
      candidate.onChangeTextureAtlas(watchAtlasCanvas)
      candidate.onAddTextureAtlasCanvas(watchAtlasCanvas)
      for (const canvas of addonCanvases)
        canvas.addEventListener('webglcontextrestored', scheduleAtlasRebuild)
      if (recovering) {
        recovering = false
        scheduleAtlasRebuild()
      }
      candidate.onContextLoss(() => {
        if (addon !== candidate) return
        release()
        recovering = true
        if (Date.now() - attachedAt >= WEBGL_STABLE_AFTER_MS) lossCount = 0
        const delay = WEBGL_RETRY_DELAYS_MS[lossCount]
        if (delay === undefined) {
          fail()
          return
        }
        lossCount += 1
        retryTimer = setTimeout(() => {
          retryTimer = null
          request()
        }, delay)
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
      failedRenderers.delete(revive)
      clearRetryTimer()
      release()
    },
  }
}
