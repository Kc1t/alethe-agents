import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createHiddenPaneRelease, HIDDEN_PANE_RELEASE_MS } from './hiddenPaneRelease'

describe('createHiddenPaneRelease', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('drops the buffer once the pane has been hidden long enough', () => {
    const release = vi.fn()
    const pane = createHiddenPaneRelease(false, release)
    pane.hidden()
    pane.hidden()
    vi.advanceTimersByTime(HIDDEN_PANE_RELEASE_MS)
    expect(release).toHaveBeenCalledTimes(1)
    expect(pane.shown()).toBe(true)
    expect(pane.shown()).toBe(false)
  })

  it('keeps the buffer of a pane shown again in time', () => {
    const release = vi.fn()
    const pane = createHiddenPaneRelease(false, release)
    pane.hidden()
    vi.advanceTimersByTime(HIDDEN_PANE_RELEASE_MS - 1)
    expect(pane.shown()).toBe(false)
    vi.advanceTimersByTime(HIDDEN_PANE_RELEASE_MS)
    expect(release).not.toHaveBeenCalled()
  })

  it('counts down from the start for a pane that mounts hidden', () => {
    const release = vi.fn()
    createHiddenPaneRelease(true, release)
    vi.advanceTimersByTime(HIDDEN_PANE_RELEASE_MS)
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('never releases after dispose', () => {
    const release = vi.fn()
    const pane = createHiddenPaneRelease(false, release)
    pane.hidden()
    pane.dispose()
    vi.advanceTimersByTime(HIDDEN_PANE_RELEASE_MS)
    expect(release).not.toHaveBeenCalled()
  })
})
