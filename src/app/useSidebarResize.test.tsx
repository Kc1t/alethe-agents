import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SidebarPanelSize } from '../lib/sidebar/sidebarPanelState'
import { useSidebarResize } from './useSidebarResize'

const SAVE_DELAY_MS = 240
const LONG_DRAG_DURATION_MS = 10_000
const SAVE_PENDING_DELAY_MS = 120
const TEST_MIN_WIDTH_PX = 220
const TEST_MAX_WIDTH_PX = 380
const SAVED_WIDTH_PX = 300
const INVALID_SAVE_CASES: Array<[string, SidebarPanelSize, boolean, boolean]> = [
  ['hidden', { inPixels: 320 }, true, true],
  ['layout not ready', { inPixels: 320 }, false, false],
  ['unchanged after rounding', { inPixels: 300.4 }, true, false],
]

function createHarness(initialSize = 300) {
  const panelRef = { current: { getSize: vi.fn(() => ({ inPixels: initialSize })) } }
  const layoutReadyRef = { current: true }
  const windowHiddenRef = { current: false }
  const save = vi.fn()
  const getSaved = vi.fn(() => ({ width: SAVED_WIDTH_PX, visible: true }))
  const options = {
    panelRef,
    layoutReadyRef,
    windowHiddenRef,
    min: TEST_MIN_WIDTH_PX,
    max: TEST_MAX_WIDTH_PX,
    getSaved,
    save,
  }
  return { options, panelRef, layoutReadyRef, windowHiddenRef, getSaved, save }
}

function advanceSaveDelay(): void {
  act(() => vi.advanceTimersByTime(SAVE_DELAY_MS))
}

describe('useSidebarResize', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('does not save during a drag no matter how long it lasts', () => {
    const harness = createHarness()
    const { result } = renderHook(() => useSidebarResize(harness.options))

    act(() => result.current.separatorProps.onPointerDown())
    act(() => vi.advanceTimersByTime(LONG_DRAG_DURATION_MS))

    expect(harness.save).not.toHaveBeenCalled()
  })

  it('saves the final size once after finishing a resize', () => {
    const harness = createHarness()
    const { result } = renderHook(() => useSidebarResize(harness.options))
    act(() => result.current.separatorProps.onPointerDown())
    harness.panelRef.current.getSize.mockReturnValue({ inPixels: 341.6 })
    act(() => result.current.finish())

    expect(harness.save).not.toHaveBeenCalled()
    advanceSaveDelay()

    expect(harness.save).toHaveBeenCalledExactlyOnceWith({ width: 342 })
  })

  it('keeps an existing pending save when finish is called again', () => {
    const harness = createHarness()
    const { result } = renderHook(() => useSidebarResize(harness.options))
    act(() => result.current.separatorProps.onKeyDown({ key: 'ArrowRight' }))
    harness.panelRef.current.getSize.mockReturnValue({ inPixels: 310 })
    act(() => result.current.finish())
    act(() => vi.advanceTimersByTime(SAVE_PENDING_DELAY_MS))
    act(() => result.current.finish())
    advanceSaveDelay()

    expect(harness.save).toHaveBeenCalledExactlyOnceWith({ width: 310 })
  })

  it('cancels a pending save when a new resize starts', () => {
    const harness = createHarness()
    const { result } = renderHook(() => useSidebarResize(harness.options))
    act(() => result.current.separatorProps.onKeyDown({ key: 'ArrowRight' }))
    act(() => result.current.finish())
    act(() => vi.advanceTimersByTime(SAVE_PENDING_DELAY_MS))
    act(() => result.current.separatorProps.onPointerDown())
    advanceSaveDelay()

    expect(harness.save).not.toHaveBeenCalled()
  })

  it.each(INVALID_SAVE_CASES)('does not save when %s', (_label, size, ready, hidden) => {
    const harness = createHarness()
    harness.panelRef.current.getSize.mockReturnValue(size)
    harness.layoutReadyRef.current = ready
    harness.windowHiddenRef.current = hidden
    const { result } = renderHook(() => useSidebarResize(harness.options))
    act(() => result.current.separatorProps.onPointerDown())
    act(() => result.current.finish())
    advanceSaveDelay()

    expect(harness.save).not.toHaveBeenCalled()
  })

  it('saves a pointer resize without waiting for the keyboard delay', () => {
    const harness = createHarness(320)
    const { result } = renderHook(() => useSidebarResize(harness.options))
    act(() => result.current.separatorProps.onPointerDown())
    act(() => result.current.finish())
    act(() => vi.advanceTimersByTime(0))

    expect(harness.save).toHaveBeenCalledExactlyOnceWith({ width: 320 })
  })

  it('saves a keyboard collapse after the panel transition', () => {
    const harness = createHarness()
    const { result } = renderHook(() => useSidebarResize(harness.options))
    act(() => result.current.separatorProps.onKeyDown({ key: 'Enter' }))
    act(() => result.current.separatorProps.onKeyUp())
    act(() => vi.advanceTimersByTime(SAVE_PENDING_DELAY_MS))
    expect(harness.save).not.toHaveBeenCalled()
    harness.panelRef.current.getSize.mockReturnValue({ inPixels: 0 })
    advanceSaveDelay()

    expect(harness.save).toHaveBeenCalledExactlyOnceWith({ visible: false })
  })

  it('ignores keys that do not resize', () => {
    const harness = createHarness(320)
    const { result } = renderHook(() => useSidebarResize(harness.options))
    act(() => result.current.separatorProps.onKeyDown({ key: 'Tab' }))

    expect(result.current.activeRef.current).toBe(false)
  })

  it('does not save when cancelled', () => {
    const harness = createHarness()
    const { result } = renderHook(() => useSidebarResize(harness.options))
    act(() => result.current.separatorProps.onPointerDown())
    act(() => result.current.finish())
    act(() => result.current.cancel())
    advanceSaveDelay()

    expect(harness.save).not.toHaveBeenCalled()
  })

  it('clears a pending save on unmount', () => {
    const harness = createHarness()
    const { result, unmount } = renderHook(() => useSidebarResize(harness.options))
    act(() => result.current.separatorProps.onPointerDown())
    act(() => result.current.finish())
    unmount()
    advanceSaveDelay()

    expect(harness.save).not.toHaveBeenCalled()
  })
})
