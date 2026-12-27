import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AWAY_THRESHOLD_PX, STICK_THRESHOLD_PX, useStickToBottom } from './useStickToBottom'

const VIEWPORT = 400
const resized: Array<() => void> = []

class ResizeObserverStub {
  constructor(private readonly callback: () => void) {
    resized.push(callback)
  }
  observe() {}
  disconnect() {}
}

function thread(contentHeight: number) {
  const element = document.createElement('section')
  let height = contentHeight
  let top = 0
  Object.defineProperty(element, 'scrollHeight', { get: () => height })
  Object.defineProperty(element, 'scrollTop', {
    get: () => top,
    set: (value: number) => {
      top = Math.max(0, Math.min(value, height - VIEWPORT))
    },
  })
  Object.defineProperty(element, 'clientHeight', { get: () => VIEWPORT })
  element.scrollTo = vi.fn((options: ScrollToOptions) => {
    element.scrollTop = options.top ?? 0
  }) as typeof element.scrollTo
  return {
    element,
    grow: (by: number) => {
      height += by
      resized.forEach((callback) => callback())
    },
    scrollTo: (top: number) => {
      element.scrollTop = top
      element.dispatchEvent(new Event('scroll'))
    },
    bottom: () => height - VIEWPORT,
  }
}

function mount(contentHeight = 2000, followKey: string | undefined = 'prompt-1') {
  const view = thread(contentHeight)
  const hook = renderHook(({ follow }) => useStickToBottom('conv-1', follow), {
    initialProps: { follow: followKey },
  })
  act(() => hook.result.current.setScrollElement(view.element))
  return { view, hook }
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  resized.length = 0
  vi.unstubAllGlobals()
})

describe('useStickToBottom', () => {
  it('keeps the reading position and skips resize work while a chat is hidden', () => {
    const view = thread(2000)
    const { result, rerender } = renderHook(
      ({ visible }) => useStickToBottom('conv-1', 'prompt-1', visible),
      { initialProps: { visible: true } },
    )
    act(() => result.current.setScrollElement(view.element))
    act(() => view.scrollTo(400))
    expect(result.current.away).toBe(true)
    rerender({ visible: false })
    view.grow(500)
    expect(view.element.scrollTop).toBe(400)
    rerender({ visible: true })
    expect(view.element.scrollTop).toBe(400)
    expect(result.current.away).toBe(true)
  })

  it('follows the reply while it grows', () => {
    const { view } = mount()
    expect(view.element.scrollTop).toBe(view.bottom())

    view.grow(300)

    expect(view.element.scrollTop).toBe(view.bottom())
  })

  it('stops following once the person scrolls up, and offers the way back', () => {
    const { view, hook } = mount()
    act(() => view.scrollTo(view.bottom() - AWAY_THRESHOLD_PX - 100))
    const readingAt = view.element.scrollTop

    view.grow(300)

    expect(view.element.scrollTop).toBe(readingAt)
    expect(hook.result.current.away).toBe(true)
  })

  it('lets go on the first wheel turn upwards, before the view moves', () => {
    const { view } = mount()
    view.element.dispatchEvent(new WheelEvent('wheel', { deltaY: -40 }))
    const before = view.element.scrollTop

    view.grow(300)

    expect(view.element.scrollTop).toBe(before)
  })

  it('follows again when the person scrolls back near the end', () => {
    const { view } = mount()
    act(() => view.scrollTo(view.bottom() - 500))
    act(() => view.scrollTo(view.bottom() - STICK_THRESHOLD_PX + 10))

    view.grow(300)

    expect(view.element.scrollTop).toBe(view.bottom())
  })

  it('does not move the text while the person is selecting it', () => {
    const { view } = mount()
    view.element.dispatchEvent(new Event('pointerdown'))
    const before = view.element.scrollTop

    view.grow(300)
    expect(view.element.scrollTop).toBe(before)

    window.dispatchEvent(new Event('pointerup'))
    view.grow(10)
    expect(view.element.scrollTop).toBe(view.bottom())
  })

  it('jumps to the end and follows again from the floating button', () => {
    const { view, hook } = mount()
    act(() => view.scrollTo(0))
    expect(hook.result.current.away).toBe(true)

    act(() => hook.result.current.jumpToBottom())
    view.grow(300)

    expect(hook.result.current.away).toBe(false)
    expect(view.element.scrollTop).toBe(view.bottom())
  })

  it('goes to the end when the person sends a new message', () => {
    const { view, hook } = mount()
    act(() => view.scrollTo(0))

    view.grow(200)
    hook.rerender({ follow: 'prompt-2' })

    expect(view.element.scrollTop).toBe(view.bottom())
    expect(hook.result.current.away).toBe(false)
  })
})
