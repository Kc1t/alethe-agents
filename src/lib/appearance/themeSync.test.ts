import { describe, expect, it } from 'vitest'

import { DEFAULT_THEME_SYNC } from '../appearance.types'
import { followSystemFrom, normalizeThemeSync, themeForScheme } from './themeSync'

describe('themeSync', () => {
  it('backfills missing or malformed values', () => {
    expect(normalizeThemeSync(undefined)).toEqual(DEFAULT_THEME_SYNC)
    expect(normalizeThemeSync({ followSystem: 'yes', light: '', dark: 'nord' })).toEqual({
      followSystem: false,
      light: DEFAULT_THEME_SYNC.light,
      dark: 'nord',
    })
  })

  it('picks the slot for the current system mode', () => {
    const sync = { followSystem: true, light: 'min-light', dark: 'dracula' }
    expect(themeForScheme(sync, true)).toBe('dracula')
    expect(themeForScheme(sync, false)).toBe('min-light')
  })

  it('keeps the theme in use when following starts', () => {
    expect(followSystemFrom(DEFAULT_THEME_SYNC, 'nord', false)).toEqual({
      followSystem: true,
      light: DEFAULT_THEME_SYNC.light,
      dark: 'nord',
    })
    expect(followSystemFrom(DEFAULT_THEME_SYNC, 'min-light', true).light).toBe('min-light')
  })
})
