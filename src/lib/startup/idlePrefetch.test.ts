import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PREFETCH_START_DELAY_MS, prefetchWhenIdle } from './idlePrefetch'

describe('prefetchWhenIdle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('loads every chunk in order, one after another, after the start delay', async () => {
    const order: string[] = []
    const loader = (name: string) => () => {
      order.push(name)
      return Promise.resolve()
    }
    prefetchWhenIdle([loader('a'), loader('b'), loader('c')])
    expect(order).toEqual([])
    await vi.advanceTimersByTimeAsync(PREFETCH_START_DELAY_MS + 5000)
    expect(order).toEqual(['a', 'b', 'c'])
  })

  it('goes on past a chunk that fails', async () => {
    const loaded = vi.fn(() => Promise.resolve())
    prefetchWhenIdle([() => Promise.reject(new Error('offline')), loaded])
    await vi.advanceTimersByTimeAsync(PREFETCH_START_DELAY_MS + 5000)
    expect(loaded).toHaveBeenCalledOnce()
  })

  it('loads nothing once stopped', async () => {
    const loaded = vi.fn(() => Promise.resolve())
    const stop = prefetchWhenIdle([loaded])
    stop()
    await vi.advanceTimersByTimeAsync(PREFETCH_START_DELAY_MS + 5000)
    expect(loaded).not.toHaveBeenCalled()
  })
})
