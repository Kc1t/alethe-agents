import { describe, expect, it } from 'vitest'

import {
  createUiStallMonitor,
  UI_STALL_FLOOD_CHARS_PER_SECOND,
  UI_STALL_MIN_MS,
  UI_STALL_SHOW_MS,
  UI_STALL_TICK_MS,
} from './uiStallMonitor'

function fakeHost() {
  let clock = 1_000
  let tick: (() => void) | null = null
  let hidden = false
  let busiest: { label: string; charsPerSecond: number } | null = null
  return {
    host: {
      now: () => clock,
      setInterval: (callback: () => void) => {
        tick = callback
        return 1
      },
      clearInterval: () => {
        tick = null
      },
      isHidden: () => hidden,
      busiest: () => busiest,
    },
    /** Fires the timer `ms` after the previous fire. */
    fireAfter(ms: number) {
      clock += ms
      tick?.()
    },
    advance(ms: number) {
      clock += ms
    },
    setHidden(value: boolean) {
      hidden = value
    },
    setBusiest(value: typeof busiest) {
      busiest = value
    },
    running: () => tick !== null,
  }
}

describe('ui stall monitor', () => {
  it('reports nothing while the timer fires on time', () => {
    const fake = fakeHost()
    const monitor = createUiStallMonitor(fake.host)
    monitor.subscribe(() => {})

    for (let i = 0; i < 10; i += 1) fake.fireAfter(UI_STALL_TICK_MS + 20)

    expect(monitor.current()).toBeNull()
  })

  it('reports a late timer as a stall and names a terminal that was flooding', () => {
    const fake = fakeHost()
    const monitor = createUiStallMonitor(fake.host)
    let heard = 0
    monitor.subscribe(() => (heard += 1))
    fake.setBusiest({ label: 'codex', charsPerSecond: UI_STALL_FLOOD_CHARS_PER_SECOND * 2 })

    fake.fireAfter(UI_STALL_TICK_MS + 1_200)

    expect(heard).toBe(1)
    expect(monitor.current()).toMatchObject({ durationMs: 1_200, flooding: { label: 'codex' } })
  })

  it('blames no terminal when none was printing much', () => {
    const fake = fakeHost()
    const monitor = createUiStallMonitor(fake.host)
    monitor.subscribe(() => {})
    fake.setBusiest({ label: 'shell', charsPerSecond: 500 })

    fake.fireAfter(UI_STALL_TICK_MS + UI_STALL_MIN_MS + 100)

    expect(monitor.current()?.flooding).toBeNull()
  })

  it('ignores the slowed timers of a hidden window, including the first tick back', () => {
    const fake = fakeHost()
    const monitor = createUiStallMonitor(fake.host)
    monitor.subscribe(() => {})

    fake.setHidden(true)
    fake.fireAfter(5_000)
    fake.setHidden(false)
    fake.fireAfter(5_000)

    expect(monitor.current()).toBeNull()
  })

  it('stops reporting the stall once it is old', () => {
    const fake = fakeHost()
    const monitor = createUiStallMonitor(fake.host)
    monitor.subscribe(() => {})
    fake.fireAfter(UI_STALL_TICK_MS + 2_000)

    fake.advance(UI_STALL_SHOW_MS + 1)

    expect(monitor.current()).toBeNull()
  })

  it('stops its timer when nobody listens', () => {
    const fake = fakeHost()
    const monitor = createUiStallMonitor(fake.host)
    const unsubscribe = monitor.subscribe(() => {})

    unsubscribe()

    expect(fake.running()).toBe(false)
  })
})
