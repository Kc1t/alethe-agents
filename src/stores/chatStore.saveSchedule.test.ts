import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createSaveSchedule } from './chatStore.saveSchedule'

describe('chat save schedule', () => {
  const save = vi.fn(async () => undefined)

  beforeEach(() => {
    vi.useFakeTimers()
    save.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('writes at most once every twenty seconds while a turn streams', () => {
    const { schedule } = createSaveSchedule(save)
    for (let second = 0; second < 60; second += 1) {
      schedule('midTurn')
      vi.advanceTimersByTime(1_000)
    }
    expect(save.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(save.mock.calls.length).toBeLessThanOrEqual(3)
  })

  it('saves right after a turn ends, even with a slower save pending', () => {
    const { schedule } = createSaveSchedule(save)
    schedule('midTurn')
    schedule('soon')
    vi.advanceTimersByTime(500)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('does not let stream events postpone a save that is due soon', () => {
    const { schedule } = createSaveSchedule(save)
    schedule('soon')
    for (let step = 0; step < 50; step += 1) {
      schedule('midTurn')
      vi.advanceTimersByTime(100)
    }
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('flushes a pending save once and nothing when there is none', async () => {
    const { schedule, flush } = createSaveSchedule(save)
    await flush()
    expect(save).not.toHaveBeenCalled()
    schedule('midTurn')
    await flush()
    vi.advanceTimersByTime(60_000)
    expect(save).toHaveBeenCalledTimes(1)
  })
})
