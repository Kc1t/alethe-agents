import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  GIT_POLL_FOCUSED_MS,
  GIT_POLL_UNFOCUSED_MS,
  gitPollDue,
  useGitStatusPolling,
} from './useGitStatusPolling'

let focused = true
let visibility: DocumentVisibilityState = 'visible'

beforeEach(() => {
  vi.useFakeTimers()
  focused = true
  visibility = 'visible'
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('gitPollDue', () => {
  it('polls every tick while the window has focus', () => {
    expect(gitPollDue(1000, 1000)).toBe(true)
  })

  it('waits for the slower interval while another app has focus', () => {
    focused = false
    expect(gitPollDue(0, GIT_POLL_UNFOCUSED_MS - 1)).toBe(false)
    expect(gitPollDue(0, GIT_POLL_UNFOCUSED_MS)).toBe(true)
  })

  it('never polls a hidden window', () => {
    visibility = 'hidden'
    expect(gitPollDue(0, GIT_POLL_UNFOCUSED_MS * 10)).toBe(false)
  })
})

describe('useGitStatusPolling', () => {
  it('refreshes on each tick when due and on window focus', () => {
    const last = { current: 0 }
    const refresh = vi.fn(async () => {
      last.current = Date.now()
    })
    renderHook(() => useGitStatusPolling(refresh, last))
    vi.advanceTimersByTime(GIT_POLL_FOCUSED_MS)
    expect(refresh).toHaveBeenCalledTimes(1)

    focused = false
    vi.advanceTimersByTime(GIT_POLL_FOCUSED_MS)
    expect(refresh).toHaveBeenCalledTimes(1)

    window.dispatchEvent(new Event('focus'))
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(refresh).toHaveBeenLastCalledWith(true)
  })

  it('stops polling once unmounted', () => {
    const refresh = vi.fn(async () => undefined)
    const { unmount } = renderHook(() => useGitStatusPolling(refresh, { current: 0 }))
    unmount()
    vi.advanceTimersByTime(GIT_POLL_UNFOCUSED_MS)
    window.dispatchEvent(new Event('focus'))
    expect(refresh).not.toHaveBeenCalled()
  })
})
