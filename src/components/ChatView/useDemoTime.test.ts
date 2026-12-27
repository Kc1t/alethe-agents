import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useDemoTime } from './useDemoTime'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe = vi.fn()
      disconnect = vi.fn()
    },
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('stands still behind another page and goes on from there when it is back', () => {
  const ref = { current: document.createElement('div') }
  const { result, rerender } = renderHook(({ visible }) => useDemoTime(ref, visible), {
    initialProps: { visible: true },
  })
  const start = result.current.ms
  act(() => void vi.advanceTimersByTime(1200))
  const shown = result.current.ms
  expect(shown).toBeGreaterThan(start)

  rerender({ visible: false })
  act(() => void vi.advanceTimersByTime(5000))
  expect(result.current.ms).toBe(shown)

  rerender({ visible: true })
  act(() => void vi.advanceTimersByTime(240))
  expect(result.current.ms).toBeGreaterThan(shown)
  expect(result.current.ms).toBeLessThan(shown + 1000)
})
