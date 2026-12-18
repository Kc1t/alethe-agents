import { describe, expect, it } from 'vitest'

import { guardHorizontalScroll, KEYSTROKE_OVERFLOW_CHECK_MS } from './terminalHorizontalScroll'

function pane() {
  const container = document.createElement('div')
  container.innerHTML =
    '<div class="xterm"><div class="xterm-viewport"></div><div class="xterm-screen"></div></div>'
  return container
}

describe('guardHorizontalScroll', () => {
  it('caps the screen width once and resets an element that scrolled sideways', () => {
    const container = pane()
    const guard = guardHorizontalScroll(container)
    const viewport = container.querySelector<HTMLElement>('.xterm-viewport')!
    expect(container.querySelector<HTMLElement>('.xterm-screen')!.style.maxWidth).toBe('100%')

    viewport.scrollLeft = 40
    viewport.dispatchEvent(new Event('scroll'))
    expect(viewport.scrollLeft).toBe(0)

    guard.dispose()
    viewport.scrollLeft = 40
    viewport.dispatchEvent(new Event('scroll'))
    expect(viewport.scrollLeft).toBe(40)
    guard.reset()
    expect(viewport.scrollLeft).toBe(0)
  })

  it('measures overflow after a keystroke at most once per interval', () => {
    const container = pane()
    let now = 0
    let reads = 0
    Object.defineProperty(container, 'clientWidth', { value: 300 })
    Object.defineProperty(container, 'scrollWidth', {
      get: () => {
        reads += 1
        return 320
      },
    })
    const guard = guardHorizontalScroll(container, () => now)

    expect(guard.overflowsAfterKeystroke()).toBe(true)
    now += KEYSTROKE_OVERFLOW_CHECK_MS - 1
    expect(guard.overflowsAfterKeystroke()).toBe(false)
    now += 1
    expect(guard.overflowsAfterKeystroke()).toBe(true)
    expect(reads).toBe(2)
  })
})
