import { describe, expect, it } from 'vitest'

import {
  createTerminalOutputScheduler,
  OUTPUT_FALLBACK_MS,
  OUTPUT_FRAME_BUDGET_MAX,
  OUTPUT_FRAME_BUDGET_MIN,
  OUTPUT_FRAME_BUDGET_START,
  OUTPUT_INPUT_GRACE_MS,
  OUTPUT_SINK_FRAME_MAX,
  type TerminalOutputSink,
} from './terminalOutputScheduler'

function fakeHost() {
  let clock = 0
  let nextHandle = 1
  const frames = new Map<number, (time: number) => void>()
  const timers = new Map<number, { at: number; run: () => void }>()
  let inputPending = false
  return {
    host: {
      requestFrame: (callback: (time: number) => void) => {
        const handle = nextHandle++
        frames.set(handle, callback)
        return handle
      },
      cancelFrame: (handle: number) => void frames.delete(handle),
      setTimer: (run: () => void, ms: number) => {
        const handle = nextHandle++
        timers.set(handle, { at: clock + ms, run })
        return handle
      },
      clearTimer: (handle: number) => void timers.delete(handle),
      now: () => clock,
      inputPending: () => inputPending,
    },
    /** Advances the clock by `ms` and runs the frame that was waiting. */
    frame(ms = 16) {
      clock += ms
      const pending = [...frames.values()]
      frames.clear()
      pending.forEach((callback) => callback(clock))
    },
    advanceTimers(ms: number) {
      clock += ms
      for (const [handle, timer] of [...timers]) {
        if (timer.at > clock) continue
        timers.delete(handle)
        timer.run()
      }
    },
    setInputPending(value: boolean) {
      inputPending = value
    },
    pendingFrames: () => frames.size,
  }
}

function queue(size: number, focused = false) {
  let pending = size
  const writes: number[] = []
  const sink: TerminalOutputSink = {
    pending: () => pending,
    drain: (budget) => {
      const take = Math.min(budget, pending)
      pending -= take
      writes.push(take)
      return take
    },
    priority: () => (focused ? 2 : 1),
  }
  return { sink, writes, left: () => pending }
}

describe('terminal output scheduler', () => {
  it('never hands one terminal more than a single write can parse quickly', () => {
    const fake = fakeHost()
    const scheduler = createTerminalOutputScheduler(fake.host)
    const busy = queue(200 * 1024)
    scheduler.register(busy.sink).schedule()

    fake.frame()

    expect(busy.writes).toEqual([OUTPUT_SINK_FRAME_MAX])
  })

  it('splits one budget between busy terminals instead of giving each its own', () => {
    const fake = fakeHost()
    const scheduler = createTerminalOutputScheduler(fake.host)
    const panes = Array.from({ length: 8 }, () => queue(200 * 1024))
    for (const pane of panes) scheduler.register(pane.sink).schedule()

    fake.frame()

    const total = panes.reduce((sum, pane) => sum + pane.writes.reduce((a, b) => a + b, 0), 0)
    expect(total).toBeLessThanOrEqual(OUTPUT_FRAME_BUDGET_START)
    expect(panes.every((pane) => pane.writes.length === 1)).toBe(true)
  })

  it('serves the focused terminal first', () => {
    const fake = fakeHost()
    const scheduler = createTerminalOutputScheduler(fake.host)
    const order: string[] = []
    const make = (name: string, focused: boolean): TerminalOutputSink => {
      let pending = 1024
      return {
        pending: () => pending,
        drain: (budget) => {
          order.push(name)
          const take = Math.min(budget, pending)
          pending -= take
          return take
        },
        priority: () => (focused ? 2 : 1),
      }
    }
    scheduler.register(make('background', false)).schedule()
    scheduler.register(make('focused', true)).schedule()

    fake.frame()

    expect(order[0]).toBe('focused')
  })

  it('shrinks the budget while frames run late and grows it back once they recover', () => {
    const fake = fakeHost()
    const scheduler = createTerminalOutputScheduler(fake.host)
    const busy = queue(50 * 1024 * 1024)
    scheduler.register(busy.sink).schedule()

    fake.frame(16)
    for (let i = 0; i < 6; i += 1) fake.frame(120)
    expect(scheduler.budget()).toBe(OUTPUT_FRAME_BUDGET_MIN)

    for (let i = 0; i < 20; i += 1) fake.frame(16)
    expect(scheduler.budget()).toBe(OUTPUT_FRAME_BUDGET_MAX)
  })

  it('steps aside right after the user scrolls, clicks or types', () => {
    const fake = fakeHost()
    const scheduler = createTerminalOutputScheduler(fake.host)
    const panes = Array.from({ length: 4 }, () => queue(200 * 1024))
    for (const pane of panes) scheduler.register(pane.sink).schedule()

    scheduler.noteInput()
    fake.frame()
    const duringInput = panes.reduce((sum, pane) => sum + (pane.writes.at(-1) ?? 0), 0)
    expect(duringInput).toBeLessThanOrEqual(OUTPUT_FRAME_BUDGET_MIN)

    fake.frame(OUTPUT_INPUT_GRACE_MS)
    const after = panes.reduce((sum, pane) => sum + (pane.writes.at(-1) ?? 0), 0)
    expect(after).toBeGreaterThan(OUTPUT_FRAME_BUDGET_MIN)
  })

  it('stops after the first write when the browser already holds an input event', () => {
    const fake = fakeHost()
    const scheduler = createTerminalOutputScheduler(fake.host)
    const first = queue(1024)
    const second = queue(1024)
    scheduler.register(first.sink).schedule()
    scheduler.register(second.sink).schedule()
    fake.setInputPending(true)

    fake.frame()

    expect(first.writes.length + second.writes.length).toBe(1)
    expect(fake.pendingFrames()).toBe(1)
  })

  it('drains on a timer when the WebView stops handing out frames', () => {
    const fake = fakeHost()
    const scheduler = createTerminalOutputScheduler(fake.host)
    const busy = queue(1024)
    scheduler.register(busy.sink).schedule()

    fake.advanceTimers(OUTPUT_FALLBACK_MS)

    expect(busy.left()).toBe(0)
  })

  it('names the terminal printing the most', () => {
    const fake = fakeHost()
    const scheduler = createTerminalOutputScheduler(fake.host)
    const loud = queue(50 * 1024 * 1024)
    const quiet = queue(100)
    scheduler.register({ ...loud.sink, label: () => 'codex' }).schedule()
    scheduler.register({ ...quiet.sink, label: () => 'shell' }).schedule()

    for (let i = 0; i < 70; i += 1) fake.frame(16)

    expect(scheduler.busiest()?.label).toBe('codex')
    expect(scheduler.busiest()?.charsPerSecond).toBeGreaterThan(100_000)
  })

  it('stops scheduling once the last terminal is gone', () => {
    const fake = fakeHost()
    const scheduler = createTerminalOutputScheduler(fake.host)
    const busy = queue(1024)
    const registration = scheduler.register(busy.sink)
    registration.schedule()

    registration.dispose()

    expect(fake.pendingFrames()).toBe(0)
  })
})
