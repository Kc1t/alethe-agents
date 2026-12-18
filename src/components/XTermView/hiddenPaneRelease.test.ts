import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createHiddenPaneRelease,
  HIDDEN_PANE_RELEASE_MS,
  releaseHiddenPanesNow,
} from './hiddenPaneRelease'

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

  it('releases panes counting down at once under memory pressure, and only those', () => {
    const waiting = vi.fn()
    const shown = vi.fn()
    const disposed = vi.fn()
    const pending = createHiddenPaneRelease(true, waiting)
    const back = createHiddenPaneRelease(true, shown)
    back.shown()
    createHiddenPaneRelease(true, disposed).dispose()
    releaseHiddenPanesNow()
    expect(waiting).toHaveBeenCalledTimes(1)
    expect(shown).not.toHaveBeenCalled()
    expect(disposed).not.toHaveBeenCalled()
    vi.advanceTimersByTime(HIDDEN_PANE_RELEASE_MS)
    expect(waiting).toHaveBeenCalledTimes(1)
    expect(pending.shown()).toBe(true)
  })
})
