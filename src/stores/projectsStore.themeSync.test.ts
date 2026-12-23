import { describe, expect, it } from 'vitest'

import { DEFAULT_THEME_SYNC } from '../lib/appearance.types'
import { normalizePreferences } from './projectsStore.migrations'

describe('theme sync preference', () => {
  it('backfills older profiles with a fixed theme', () => {
    expect(normalizePreferences({ uiTheme: 'nord' }).themeSync).toEqual(DEFAULT_THEME_SYNC)
  })

  it('keeps a stored follow-system choice', () => {
    const themeSync = { followSystem: true, light: 'min-light', dark: 'dracula' }
    expect(normalizePreferences({ themeSync }).themeSync).toEqual(themeSync)
  })
})
