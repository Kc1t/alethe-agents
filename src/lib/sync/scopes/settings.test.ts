import { describe, expect, it, vi } from 'vitest'

import { SYNC_FORMAT } from '../contract'
import type { ScopeContext } from '../host'
import { settingsScope } from './settings'

function contextWith(setPreferences: ReturnType<typeof vi.fn>): ScopeContext {
  return { host: { setPreferences, setPluginEnabled: vi.fn() } } as unknown as ScopeContext
}

const payload = (preferences: Record<string, unknown>) => ({
  format: SYNC_FORMAT,
  preferences,
  plugins: {},
})

describe('settings sync', () => {
  it('ignores a synced UI theme while this device follows its system mode', async () => {
    const setPreferences = vi.fn()
    const followSystem = { followSystem: true, light: 'min-light', dark: 'dracula' }
    await settingsScope.apply(
      contextWith(setPreferences),
      payload({ uiTheme: 'nord', themeSync: followSystem, uiZoom: 1.1 }),
      payload({ uiTheme: 'dracula', themeSync: followSystem, uiZoom: 1 }),
    )
    expect(setPreferences).toHaveBeenCalledWith({ uiZoom: 1.1 })
  })

  it('applies a synced UI theme when the theme is fixed', async () => {
    const setPreferences = vi.fn()
    const fixed = { followSystem: false, light: 'min-light', dark: 'dracula' }
    await settingsScope.apply(
      contextWith(setPreferences),
      payload({ uiTheme: 'nord', themeSync: fixed }),
      payload({ uiTheme: 'dracula', themeSync: fixed }),
    )
    expect(setPreferences).toHaveBeenCalledWith({ uiTheme: 'nord' })
  })
})
