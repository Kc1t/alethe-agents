import { describe, expect, it } from 'vitest'

import type { AppSetup, OtherApp, OtherAppSettings } from '../tauri'
import { importedPreferences, mergedSettings, settingsFrom } from './otherAppSettings'

const setup = (app: OtherApp, settings: Partial<OtherAppSettings>): AppSetup => ({
  app,
  projects: [],
  settings: {
    appearance: null,
    terminalTheme: null,
    terminalFont: null,
    defaultAgent: null,
    customShortcuts: 0,
    ...settings,
  },
})

describe('other app settings', () => {
  it('turns what Orca saved into Alethe preferences', () => {
    const orca = setup('orca', {
      appearance: 'dark',
      terminalTheme: 'Tokyo Night',
      terminalFont: 'JetBrains Mono',
      defaultAgent: 'mimo-code',
    })
    expect(settingsFrom(orca).agent).toBe('mimo')
    expect(importedPreferences(settingsFrom(orca))).toEqual({
      themeSync: { followSystem: false, light: 'elite-original', dark: 'orca' },
      uiTheme: 'orca',
      terminalTheme: 'tokyo-night',
      terminalFontFamily: 'JetBrains Mono',
    })
  })

  it('follows the system without fixing a theme', () => {
    const patch = importedPreferences(settingsFrom(setup('t3', { appearance: 'system' })))
    expect(patch.themeSync?.followSystem).toBe(true)
    expect(patch).not.toHaveProperty('uiTheme')
  })

  it('leaves out themes and agents Alethe does not have', () => {
    const orca = setup('orca', { terminalTheme: 'Monokai', defaultAgent: 'aider' })
    expect(settingsFrom(orca)).toEqual({})
  })

  it('keeps the first app when two disagree and fills in the rest', () => {
    const merged = mergedSettings([
      setup('orca', { terminalFont: 'Fira Code' }),
      setup('t3', { terminalFont: 'Hack', appearance: 'light' }),
    ])
    expect(merged.terminalFont).toBe('Fira Code')
    expect(merged.look?.mode).toBe('light')
  })
})
