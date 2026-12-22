import { describe, expect, it, vi } from 'vitest'

import { SYNC_FORMAT } from '../contract'
import type { ScopeContext } from '../host'
import { settingsScope } from './settings'

function contextWith(
  setPreferences: ReturnType<typeof vi.fn>,
  preferences: Record<string, unknown> = {},
): ScopeContext {
  const host = { preferences: () => preferences, setPreferences, setPluginEnabled: vi.fn() }
  return { host } as unknown as ScopeContext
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

  it('never lets another computer decide whether agents control this one', async () => {
    const setPreferences = vi.fn()
    const here = { orchestration: { workers: 2, workspaceControl: true } }
    await settingsScope.apply(
      contextWith(setPreferences, here),
      payload({ orchestration: { workers: 4 } }),
      payload({ orchestration: { workers: 2 } }),
    )
    expect(setPreferences).toHaveBeenCalledWith({
      orchestration: { workers: 4, workspaceControl: true },
    })
  })

  it('never shares the trusted folders and never takes them from another computer', async () => {
    const setPreferences = vi.fn()
    const here = { orchestration: { workers: 2, trustedFolders: ['/work'] } }
    const there = { orchestration: { workers: 4, trustedFolders: ['/everything'] } }
    const ctx = contextWith(setPreferences, here)
    ctx.host.plugins = async () => []

    const shared = await settingsScope.collect(ctx)
    expect(shared.preferences).toEqual({ orchestration: { workers: 2 } })
    const received = settingsScope.parse(payload(there))
    if (!received) throw new Error('the payload was refused')
    expect(received.preferences).toEqual({ orchestration: { workers: 4 } })
    await settingsScope.apply(ctx, received, shared)
    expect(setPreferences).toHaveBeenCalledWith({
      orchestration: { workers: 4, trustedFolders: ['/work'] },
    })
  })
})
