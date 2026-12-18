import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { markThemeSwitch, THEME_SWITCH_MS } from './themeSwitch'

describe('markThemeSwitch', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('marks the root only for the length of the switch', () => {
    const root = document.createElement('html')
    markThemeSwitch(root)
    expect(root.dataset.themeSwitching).toBe('')
    vi.advanceTimersByTime(THEME_SWITCH_MS)
    expect(root.dataset.themeSwitching).toBeUndefined()
  })

  it('restarts the window when the theme changes again', () => {
    const root = document.createElement('html')
    markThemeSwitch(root)
    vi.advanceTimersByTime(THEME_SWITCH_MS - 50)
    markThemeSwitch(root)
    vi.advanceTimersByTime(100)
    expect(root.dataset.themeSwitching).toBe('')
    vi.advanceTimersByTime(THEME_SWITCH_MS)
    expect(root.dataset.themeSwitching).toBeUndefined()
  })
})
