import { describe, expect, it } from 'vitest'

import { mirrorTerminalBackground } from './terminalBackground'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function pane() {
  const container = document.createElement('div')
  container.style.background = 'rgb(20, 20, 20)'
  const viewport = document.createElement('div')
  viewport.className = 'xterm-viewport'
  container.append(viewport)
  return { container, viewport }
}

describe('mirrorTerminalBackground', () => {
  it('paints the pane with the background set on the viewport', async () => {
    const { container, viewport } = pane()
    mirrorTerminalBackground(container)
    viewport.style.backgroundColor = 'rgb(1, 2, 3)'
    await settle()
    expect(container.style.backgroundColor).toBe('rgb(1, 2, 3)')
  })

  it('stops after the cleanup', async () => {
    const { container, viewport } = pane()
    mirrorTerminalBackground(container)()
    viewport.style.backgroundColor = 'rgb(1, 2, 3)'
    await settle()
    expect(container.style.backgroundColor).toBe('rgb(20, 20, 20)')
  })
})
