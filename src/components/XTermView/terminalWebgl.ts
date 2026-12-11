import { WebglAddon } from '@xterm/addon-webgl'
import type { Terminal } from '@xterm/xterm'

import { isLinux } from '../../lib/platform'

export const MAX_WEBGL_TERMINALS = 8

let activeWebglTerminals = 0

export function activeWebglTerminalCount() {
  return activeWebglTerminals
}

export type TerminalWebglRenderer = {
  setActive: (active: boolean) => void
  dispose: () => void
}

export function createTerminalWebglRenderer(terminal: Terminal): TerminalWebglRenderer {
  let addon: WebglAddon | null = null
  let disposed = false

  const release = () => {
    if (!addon) return
    const current = addon
    addon = null
    activeWebglTerminals -= 1
    current.dispose()
  }

  const attach = () => {
    if (addon || disposed || activeWebglTerminals >= MAX_WEBGL_TERMINALS) return
    if (isLinux()) return
    const candidate = new WebglAddon()
    try {
      terminal.loadAddon(candidate)
    } catch (error) {
      candidate.dispose()
      if (import.meta.env.DEV) console.warn('[Alethe][xterm] WebGL unavailable, using DOM', error)
      return
    }
    addon = candidate
    activeWebglTerminals += 1
    candidate.onContextLoss(release)
  }

  return {
    setActive: (active) => (active ? attach() : release()),
    dispose: () => {
      disposed = true
      release()
    },
  }
}
