import { afterEach, describe, expect, it, vi } from 'vitest'

import { IO_TIMESTAMP_THROTTLE_MS, ptyLastIoAt } from '../lib/pty/ptyIoClock'
import { useTerminalsStore } from './terminalsStore'

describe('terminals runtime activity', () => {
  afterEach(() => {
    vi.useRealTimers()
    useTerminalsStore.getState().reset()
  })

  it('coalesces high-frequency PTY activity timestamps', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const store = useTerminalsStore.getState()
    store.registerPty('pty-1')
    const initialIoAt = ptyLastIoAt('pty-1')!

    store.recordIo('pty-1')
    vi.advanceTimersByTime(IO_TIMESTAMP_THROTTLE_MS - 1)
    store.recordIo('pty-1')

    expect(ptyLastIoAt('pty-1')).toBe(initialIoAt)

    vi.advanceTimersByTime(1)
    store.recordIo('pty-1')

    expect(ptyLastIoAt('pty-1')! - initialIoAt).toBe(IO_TIMESTAMP_THROTTLE_MS)
  })

  it('records PTY I/O without updating the store', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const store = useTerminalsStore.getState()
    store.registerPty('pty-1')
    const before = useTerminalsStore.getState().byPtyId
    const listener = vi.fn()
    const unsubscribe = useTerminalsStore.subscribe(listener)

    vi.advanceTimersByTime(IO_TIMESTAMP_THROTTLE_MS)
    store.recordIo('pty-1')
    unsubscribe()

    expect(listener).not.toHaveBeenCalled()
    expect(useTerminalsStore.getState().byPtyId).toBe(before)
    expect(ptyLastIoAt('pty-1')).toBe(Date.now())
  })

  it('ignores I/O for an unknown PTY and forgets one that is unregistered', () => {
    const store = useTerminalsStore.getState()
    store.recordIo('pty-ghost')
    expect(ptyLastIoAt('pty-ghost')).toBeUndefined()

    store.registerPty('pty-1')
    expect(ptyLastIoAt('pty-1')).toBeDefined()
    store.unregister('pty-1')
    expect(ptyLastIoAt('pty-1')).toBeUndefined()
  })

  it('drops the idle park reason once the pane is resumed', () => {
    const store = useTerminalsStore.getState()
    store.registerPty('pty-1')
    store.markSuspended('pty-1', 'idle')
    expect(useTerminalsStore.getState().byPtyId['pty-1']?.parkReason).toBe('idle')

    store.beginRestart('pty-1')
    expect(useTerminalsStore.getState().byPtyId['pty-1']?.parkReason).toBeUndefined()

    store.markSuspended('pty-1')
    expect(useTerminalsStore.getState().byPtyId['pty-1']?.parkReason).toBeUndefined()
  })
})
