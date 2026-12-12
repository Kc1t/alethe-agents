import type { Terminal } from '@xterm/xterm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const addons = vi.hoisted(() => [] as Array<{ loseContext: () => void; disposed: boolean }>)

vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: class {
    disposed = false
    private lossHandler: (() => void) | null = null
    constructor() {
      addons.push(this)
    }
    onContextLoss(handler: () => void) {
      this.lossHandler = handler
    }
    loseContext() {
      this.lossHandler?.()
    }
    dispose() {
      this.disposed = true
    }
  },
}))

import {
  activeWebglTerminalCount,
  createTerminalWebglRenderer,
  MAX_WEBGL_TERMINALS,
  retryFailedWebglRenderers,
  type TerminalWebglRenderer,
  waitingWebglTerminalCount,
  WEBGL_MAX_LOAD_FAILURES,
  WEBGL_RELEASE_DELAY_MS,
  WEBGL_RETRY_DELAYS_MS,
  WEBGL_STABLE_AFTER_MS,
} from './terminalWebgl'

const terminalLoading = (load: () => void = () => {}) =>
  ({ loadAddon: vi.fn(load) }) as unknown as Terminal

describe('terminal WebGL renderer', () => {
  const renderers: TerminalWebglRenderer[] = []
  const track = (renderer: TerminalWebglRenderer) => {
    renderers.push(renderer)
    return renderer
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    renderers.splice(0).forEach((renderer) => renderer.dispose())
    addons.length = 0
    vi.useRealTimers()
  })

  it('attaches WebGL while on screen and releases it a little after it leaves', () => {
    const renderer = track(createTerminalWebglRenderer(terminalLoading()))

    renderer.setActive(true)
    expect(activeWebglTerminalCount()).toBe(1)

    renderer.setActive(false)
    expect(addons[0].disposed).toBe(false)
    vi.advanceTimersByTime(WEBGL_RELEASE_DELAY_MS)
    expect(addons[0].disposed).toBe(true)
    expect(activeWebglTerminalCount()).toBe(0)
  })

  it('keeps the context across a quick switch away and back', () => {
    const terminal = terminalLoading()
    const renderer = track(createTerminalWebglRenderer(terminal))

    renderer.setActive(true)
    renderer.setActive(false)
    vi.advanceTimersByTime(WEBGL_RELEASE_DELAY_MS / 2)
    renderer.setActive(true)
    vi.advanceTimersByTime(WEBGL_RELEASE_DELAY_MS * 2)

    expect(terminal.loadAddon).toHaveBeenCalledTimes(1)
    expect(addons[0].disposed).toBe(false)
    expect(activeWebglTerminalCount()).toBe(1)
  })

  it('falls back to the DOM renderer when WebGL fails to load', () => {
    const renderer = track(
      createTerminalWebglRenderer(
        terminalLoading(() => {
          throw new Error('WebGL2 not supported')
        }),
      ),
    )

    renderer.setActive(true)

    expect(addons[0].disposed).toBe(true)
    expect(activeWebglTerminalCount()).toBe(0)
  })

  it('tries again with a growing delay after lost contexts, then waits for focus', () => {
    const terminal = terminalLoading()
    const renderer = track(createTerminalWebglRenderer(terminal))
    renderer.setActive(true)

    WEBGL_RETRY_DELAYS_MS.forEach((delay, index) => {
      addons[index].loseContext()
      expect(activeWebglTerminalCount()).toBe(0)
      vi.advanceTimersByTime(delay)
      expect(terminal.loadAddon).toHaveBeenCalledTimes(index + 2)
      expect(activeWebglTerminalCount()).toBe(1)
    })

    addons[WEBGL_RETRY_DELAYS_MS.length].loseContext()
    vi.advanceTimersByTime((WEBGL_RETRY_DELAYS_MS.at(-1) ?? 0) * 2)
    expect(activeWebglTerminalCount()).toBe(0)

    window.dispatchEvent(new Event('focus'))
    expect(activeWebglTerminalCount()).toBe(1)
  })

  it('starts the retry schedule over after a context that lived a while', () => {
    const terminal = terminalLoading()
    const renderer = track(createTerminalWebglRenderer(terminal))
    renderer.setActive(true)

    for (let round = 0; round < WEBGL_RETRY_DELAYS_MS.length + 2; round += 1) {
      vi.advanceTimersByTime(WEBGL_STABLE_AFTER_MS)
      addons.at(-1)?.loseContext()
      vi.advanceTimersByTime(WEBGL_RETRY_DELAYS_MS[0])
      expect(activeWebglTerminalCount()).toBe(1)
    }
  })

  it('stops reviving a terminal whose WebGL keeps failing to load', () => {
    const terminal = terminalLoading(() => {
      throw new Error('WebGL2 not supported')
    })
    track(createTerminalWebglRenderer(terminal)).setActive(true)

    for (let index = 0; index < WEBGL_MAX_LOAD_FAILURES + 2; index += 1) retryFailedWebglRenderers()

    expect(terminal.loadAddon).toHaveBeenCalledTimes(WEBGL_MAX_LOAD_FAILURES)
  })

  it('keeps terminals beyond the WebGL cap on the DOM renderer', () => {
    const terminals = Array.from({ length: MAX_WEBGL_TERMINALS + 1 }, () => terminalLoading())
    terminals.forEach((terminal) => track(createTerminalWebglRenderer(terminal)).setActive(true))

    expect(activeWebglTerminalCount()).toBe(MAX_WEBGL_TERMINALS)
    expect(terminals.at(-1)?.loadAddon).not.toHaveBeenCalled()
  })

  it('hands a freed slot to the terminal that waited for it', () => {
    const holders = Array.from({ length: MAX_WEBGL_TERMINALS }, () =>
      track(createTerminalWebglRenderer(terminalLoading())),
    )
    holders.forEach((renderer) => renderer.setActive(true))
    const late = terminalLoading()
    track(createTerminalWebglRenderer(late)).setActive(true)
    expect(late.loadAddon).not.toHaveBeenCalled()
    expect(waitingWebglTerminalCount()).toBe(1)

    // Someone is waiting, so the slot moves on at once rather than after the release delay.
    holders[0].setActive(false)

    expect(late.loadAddon).toHaveBeenCalledTimes(1)
    expect(waitingWebglTerminalCount()).toBe(0)
    expect(activeWebglTerminalCount()).toBe(MAX_WEBGL_TERMINALS)
  })

  it('takes the slot of a terminal that already left the screen', () => {
    const holders = Array.from({ length: MAX_WEBGL_TERMINALS }, () =>
      track(createTerminalWebglRenderer(terminalLoading())),
    )
    holders.forEach((renderer) => renderer.setActive(true))
    holders[0].setActive(false)
    expect(activeWebglTerminalCount()).toBe(MAX_WEBGL_TERMINALS)

    const late = terminalLoading()
    track(createTerminalWebglRenderer(late)).setActive(true)

    expect(addons[0].disposed).toBe(true)
    expect(late.loadAddon).toHaveBeenCalledTimes(1)
    expect(activeWebglTerminalCount()).toBe(MAX_WEBGL_TERMINALS)
  })

  it('leaves the line when it goes off screen before a slot frees', () => {
    const holders = Array.from({ length: MAX_WEBGL_TERMINALS }, () =>
      track(createTerminalWebglRenderer(terminalLoading())),
    )
    holders.forEach((renderer) => renderer.setActive(true))
    const late = terminalLoading()
    const waiter = track(createTerminalWebglRenderer(late))
    waiter.setActive(true)
    waiter.setActive(false)

    holders[0].dispose()

    expect(late.loadAddon).not.toHaveBeenCalled()
    expect(waitingWebglTerminalCount()).toBe(0)
  })

  it('loses the GPU context of the canvas the addon added when it gives the slot up', () => {
    const loseContext = vi.fn()
    const preexisting = { getContext: vi.fn() }
    const webglCanvas = { getContext: () => ({ getExtension: () => ({ loseContext }) }) }
    const canvases: unknown[] = [preexisting]
    const terminal = {
      element: { querySelectorAll: () => canvases },
      loadAddon: vi.fn(() => canvases.push(webglCanvas)),
    } as unknown as Terminal
    const renderer = track(createTerminalWebglRenderer(terminal))

    renderer.setActive(true)
    expect(loseContext).not.toHaveBeenCalled()
    renderer.dispose()

    expect(loseContext).toHaveBeenCalledTimes(1)
    expect(preexisting.getContext).not.toHaveBeenCalled()
  })
})
