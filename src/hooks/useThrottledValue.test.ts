import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useThrottledValue } from './useThrottledValue'

describe('useThrottledValue', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('passes the value through when not enabled', () => {
    const { result, rerender } = renderHook(({ value }) => useThrottledValue(value, 100, false), {
      initialProps: { value: 'a' },
    })
    rerender({ value: 'ab' })
    expect(result.current).toBe('ab')
  })

  it('shows at most one update per interval and ends on the latest value', () => {
    const { result, rerender } = renderHook(({ value }) => useThrottledValue(value, 100, true), {
      initialProps: { value: 'a' },
    })
    act(() => vi.advanceTimersByTime(0))
    expect(result.current).toBe('a')

    rerender({ value: 'ab' })
    act(() => vi.advanceTimersByTime(40))
    rerender({ value: 'abc' })
    act(() => vi.advanceTimersByTime(40))
    expect(result.current).toBe('a')

    act(() => vi.advanceTimersByTime(20))
    expect(result.current).toBe('abc')
  })

  it('shows the latest value at once when streaming stops', () => {
    const { result, rerender } = renderHook(
      ({ value, enabled }) => useThrottledValue(value, 100, enabled),
      { initialProps: { value: 'a', enabled: true } },
    )
    act(() => vi.advanceTimersByTime(0))
    rerender({ value: 'abc', enabled: true })
    expect(result.current).toBe('a')
    rerender({ value: 'abc', enabled: false })
    expect(result.current).toBe('abc')
  })
})
