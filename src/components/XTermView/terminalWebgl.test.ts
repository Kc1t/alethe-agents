import type { Terminal } from '@xterm/xterm'
import { afterEach, describe, expect, it, vi } from 'vitest'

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

const platform = vi.hoisted(() => ({ linux: false }))
vi.mock('../../lib/platform', () => ({ isLinux: () => platform.linux }))

import {
  activeWebglTerminalCount,
  createTerminalWebglRenderer,
  MAX_WEBGL_TERMINALS,
  type TerminalWebglRenderer,
} from './terminalWebgl'

const terminalLoading = (load: () => void = () => {}) =>
  ({ loadAddon: vi.fn(load) }) as unknown as Terminal

describe('terminal WebGL renderer', () => {
  const renderers: TerminalWebglRenderer[] = []
  const track = (renderer: TerminalWebglRenderer) => {
    renderers.push(renderer)
    return renderer
  }

  afterEach(() => {
    renderers.splice(0).forEach((renderer) => renderer.dispose())
    addons.length = 0
    platform.linux = false
  })

  it('keeps Linux terminals on the DOM renderer', () => {
    platform.linux = true
    const terminal = terminalLoading()
    track(createTerminalWebglRenderer(terminal)).setActive(true)

    expect(terminal.loadAddon).not.toHaveBeenCalled()
    expect(activeWebglTerminalCount()).toBe(0)
  })

  it('attaches WebGL while visible and releases it when hidden', () => {
    const renderer = track(createTerminalWebglRenderer(terminalLoading()))

    renderer.setActive(true)
    expect(activeWebglTerminalCount()).toBe(1)

    renderer.setActive(false)
    expect(addons[0].disposed).toBe(true)
    expect(activeWebglTerminalCount()).toBe(0)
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

  it('drops to the DOM renderer when the WebGL context is lost', () => {
    const renderer = track(createTerminalWebglRenderer(terminalLoading()))
    renderer.setActive(true)

    addons[0].loseContext()

    expect(addons[0].disposed).toBe(true)
    expect(activeWebglTerminalCount()).toBe(0)
  })

  it('keeps terminals beyond the WebGL cap on the DOM renderer', () => {
    const terminals = Array.from({ length: MAX_WEBGL_TERMINALS + 1 }, () => terminalLoading())
    terminals.forEach((terminal) => track(createTerminalWebglRenderer(terminal)).setActive(true))

    expect(activeWebglTerminalCount()).toBe(MAX_WEBGL_TERMINALS)
    expect(terminals.at(-1)?.loadAddon).not.toHaveBeenCalled()
  })
})
