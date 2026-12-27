import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useActiveOutline } from './useActiveOutline'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function transcript(count: number) {
  const scroller = document.createElement('section')
  const read = vi.fn()
  Object.defineProperty(scroller, 'clientHeight', { value: 1000 })
  const ids = Array.from({ length: count }, (_, index) => `prompt-${index}`)
  for (const [index, id] of ids.entries()) {
    const prompt = document.createElement('div')
    prompt.dataset.outlineId = id
    prompt.getBoundingClientRect = () => {
      read()
      return new DOMRect(0, index * 100 - scroller.scrollTop, 100, 50)
    }
    scroller.append(prompt)
  }
  const query = vi.spyOn(scroller, 'querySelectorAll')
  return { scroller, ids, read, query }
}

function frame() {
  act(() => vi.advanceTimersByTime(20))
}

it('finds the current prompt in a long transcript with logarithmic layout reads', () => {
  const { scroller, ids, read, query } = transcript(1024)
  const { result } = renderHook(() => useActiveOutline(scroller, ids))
  frame()
  expect(result.current).toBe('prompt-3')
  expect(read.mock.calls.length).toBeLessThanOrEqual(11)
  read.mockClear()
  scroller.scrollTop = 50_000
  scroller.dispatchEvent(new Event('scroll'))
  frame()
  expect(result.current).toBe('prompt-503')
  expect(read.mock.calls.length).toBeLessThanOrEqual(11)
  expect(query).toHaveBeenCalledTimes(1)
})

it('cancels pending measurements while hidden and recomputes when shown', () => {
  const { scroller, ids, read } = transcript(12)
  const { result, rerender, unmount } = renderHook(
    ({ visible }) => useActiveOutline(scroller, ids, visible),
    { initialProps: { visible: true } },
  )
  rerender({ visible: false })
  scroller.dispatchEvent(new Event('scroll'))
  window.dispatchEvent(new Event('resize'))
  frame()
  expect(read).not.toHaveBeenCalled()
  scroller.scrollTop = 500
  rerender({ visible: true })
  frame()
  expect(result.current).toBe('prompt-8')
  read.mockClear()
  scroller.dispatchEvent(new Event('scroll'))
  unmount()
  frame()
  expect(read).not.toHaveBeenCalled()
})
