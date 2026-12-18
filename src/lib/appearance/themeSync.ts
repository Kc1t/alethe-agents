import { DEFAULT_THEME_SYNC, type ThemeSync } from '../appearance.types'
import type { Theme } from '../types'

export const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)'

export type ThemeSlot = 'light' | 'dark'

function themeOr(value: unknown, fallback: Theme): Theme {
  return typeof value === 'string' && value.trim() ? value : fallback
}

export function normalizeThemeSync(raw: unknown): ThemeSync {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_THEME_SYNC }
  const value = raw as Partial<Record<keyof ThemeSync, unknown>>
  return {
    followSystem: value.followSystem === true,
    light: themeOr(value.light, DEFAULT_THEME_SYNC.light),
    dark: themeOr(value.dark, DEFAULT_THEME_SYNC.dark),
  }
}

export function systemPrefersDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_SCHEME_QUERY).matches
}

export function themeForScheme(sync: ThemeSync, dark: boolean): Theme {
  return dark ? sync.dark : sync.light
}

// Turning it on keeps the theme in use, filed under the mode it suits
export function followSystemFrom(
  sync: ThemeSync,
  uiTheme: Theme,
  uiThemeIsLight: boolean,
): ThemeSync {
  const slot: ThemeSlot = uiThemeIsLight ? 'light' : 'dark'
  return { ...sync, followSystem: true, [slot]: uiTheme }
}
