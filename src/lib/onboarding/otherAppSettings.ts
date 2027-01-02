import { DEFAULT_THEME_SYNC, type ThemeSync } from '../appearance.types'
import type { AppSetup, OtherApp } from '../tauri'
import { type AgentType, ALL_AGENT_TYPES, type Theme } from '../types'

type ThemePair = Pick<ThemeSync, 'light' | 'dark'>

export type ImportedSettings = {
  look?: { mode: 'system' | 'dark' | 'light'; themes: ThemePair }
  terminalTheme?: Theme
  terminalFont?: string
  agent?: AgentType
}

export type ImportedPreferences = {
  themeSync?: ThemeSync
  uiTheme?: Theme
  terminalTheme?: Theme
  terminalFontFamily?: string
}

const DEFAULT_PAIR: ThemePair = { light: DEFAULT_THEME_SYNC.light, dark: DEFAULT_THEME_SYNC.dark }

const APP_THEMES: Record<OtherApp, ThemePair> = {
  orca: { ...DEFAULT_PAIR, dark: 'orca' },
  t3: DEFAULT_PAIR,
  maestri: DEFAULT_PAIR,
}

const TERMINAL_THEMES: ReadonlyMap<string, Theme> = new Map([
  ['Dracula', 'dracula'],
  ['Nord', 'nord'],
  ['Gruvbox Dark', 'gruvbox'],
  ['Solarized Dark', 'solarized'],
  ['Tokyo Night', 'tokyo-night'],
])

const AGENT_ALIASES: ReadonlyMap<string, AgentType> = new Map([
  ['claude-agent-teams', 'claude'],
  ['mimo-code', 'mimo'],
  ['opencode2', 'opencode'],
])

function agentOf(id: string): AgentType | undefined {
  return AGENT_ALIASES.get(id) ?? ALL_AGENT_TYPES.find((type) => type === id)
}

export function settingsFrom({ app, settings }: AppSetup): ImportedSettings {
  const { appearance, terminalTheme, terminalFont, defaultAgent } = settings
  const theme = terminalTheme ? TERMINAL_THEMES.get(terminalTheme) : undefined
  const agent = defaultAgent ? agentOf(defaultAgent) : undefined
  return {
    ...(appearance ? { look: { mode: appearance, themes: APP_THEMES[app] } } : {}),
    ...(theme ? { terminalTheme: theme } : {}),
    ...(terminalFont ? { terminalFont } : {}),
    ...(agent ? { agent } : {}),
  }
}

// When two apps disagree, the first one in the list wins.
export function mergedSettings(apps: readonly AppSetup[]): ImportedSettings {
  return apps.reduce<ImportedSettings>((merged, app) => ({ ...settingsFrom(app), ...merged }), {})
}

export function importedPreferences(imported: ImportedSettings): ImportedPreferences {
  const { look, terminalTheme, terminalFont } = imported
  return {
    ...(look ? { themeSync: { ...look.themes, followSystem: look.mode === 'system' } } : {}),
    ...(look && look.mode !== 'system' ? { uiTheme: look.themes[look.mode] } : {}),
    ...(terminalTheme ? { terminalTheme } : {}),
    ...(terminalFont ? { terminalFontFamily: terminalFont } : {}),
  }
}
