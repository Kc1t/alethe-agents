import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DISCOVERY_FAST_ATTEMPTS,
  DISCOVERY_FAST_DELAY_MS,
  DISCOVERY_SLOW_ATTEMPTS,
  DISCOVERY_SLOW_DELAY_MS,
  DISCOVERY_WAKE_ATTEMPTS,
  startSessionDiscoveryPolling,
} from './sessionDiscoveryPolling'

const FULL_PLAN_MS =
  DISCOVERY_FAST_ATTEMPTS * DISCOVERY_FAST_DELAY_MS +
  DISCOVERY_SLOW_ATTEMPTS * DISCOVERY_SLOW_DELAY_MS

describe('startSessionDiscoveryPolling', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('backs off and stops after a bounded number of scans', async () => {
    const check = vi.fn(async () => false)
    startSessionDiscoveryPolling({ check, isActive: () => true })

    await vi.advanceTimersByTimeAsync(DISCOVERY_FAST_ATTEMPTS * DISCOVERY_FAST_DELAY_MS)
    expect(check).toHaveBeenCalledTimes(DISCOVERY_FAST_ATTEMPTS)

    await vi.advanceTimersByTimeAsync(DISCOVERY_SLOW_DELAY_MS - 1)
    expect(check).toHaveBeenCalledTimes(DISCOVERY_FAST_ATTEMPTS)

    await vi.advanceTimersByTimeAsync(FULL_PLAN_MS * 10)
    expect(check).toHaveBeenCalledTimes(DISCOVERY_FAST_ATTEMPTS + DISCOVERY_SLOW_ATTEMPTS)
  })

  it('does not scan while the pane is hidden and keeps its tries for later', async () => {
    let active = false
    const check = vi.fn(async () => false)
    startSessionDiscoveryPolling({ check, isActive: () => active })

    await vi.advanceTimersByTimeAsync(FULL_PLAN_MS * 2)
    expect(check).not.toHaveBeenCalled()

    active = true
    await vi.advanceTimersByTimeAsync(FULL_PLAN_MS * 2)
    expect(check).toHaveBeenCalledTimes(DISCOVERY_FAST_ATTEMPTS + DISCOVERY_SLOW_ATTEMPTS)
  })

  it('stops once the conversation is found', async () => {
    const check = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    const polling = startSessionDiscoveryPolling({ check, isActive: () => true })

    await vi.advanceTimersByTimeAsync(FULL_PLAN_MS)
    expect(check).toHaveBeenCalledTimes(2)

    polling.wake()
    await vi.advanceTimersByTimeAsync(FULL_PLAN_MS)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('a submitted prompt starts a short burst after the tries ran out', async () => {
    const check = vi.fn(async () => false)
    const polling = startSessionDiscoveryPolling({ check, isActive: () => true })
    await vi.advanceTimersByTimeAsync(FULL_PLAN_MS * 2)
    const before = check.mock.calls.length

    polling.wake()
    await vi.advanceTimersByTimeAsync(DISCOVERY_FAST_DELAY_MS)
    expect(check).toHaveBeenCalledTimes(before + 1)

    await vi.advanceTimersByTimeAsync(FULL_PLAN_MS)
    expect(check).toHaveBeenCalledTimes(before + DISCOVERY_WAKE_ATTEMPTS)
  })

  it('a failed scan counts as a miss', async () => {
    const check = vi.fn().mockRejectedValueOnce(new Error('cli')).mockResolvedValue(true)
    startSessionDiscoveryPolling({ check, isActive: () => true })
    await vi.advanceTimersByTimeAsync(FULL_PLAN_MS)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('stop cancels the pending scan', async () => {
    const check = vi.fn(async () => false)
    const polling = startSessionDiscoveryPolling({ check, isActive: () => true })
    polling.stop()
    polling.wake()
    await vi.advanceTimersByTimeAsync(FULL_PLAN_MS)
    expect(check).not.toHaveBeenCalled()
  })
})
