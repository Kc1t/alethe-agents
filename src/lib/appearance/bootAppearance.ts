import { setWindowBackground } from '../tauri'
import { DEFAULT_PREFERENCES, type Theme } from '../types'

/**
 * Remembers the last applied theme and visual style so the startup screen,
 * which renders before `projects.json` hydrates, paints with the user's
 * appearance instead of the default dark theme.
 */
const BOOT_APPEARANCE_KEY = 'alethe:boot-appearance'
const HEX_COLOR = /^#[0-9a-f]{6}$/i

interface BootAppearance {
  theme: string
  visualStyle: string
}

const SAFE_TOKEN = /^[a-z0-9-]{1,64}$/i

export function applyBootAppearance(root: HTMLElement = document.documentElement): void {
  try {
    const raw = localStorage.getItem(BOOT_APPEARANCE_KEY)
    if (!raw) return
    const saved = JSON.parse(raw) as Partial<BootAppearance>
    if (typeof saved.theme === 'string' && SAFE_TOKEN.test(saved.theme)) {
      root.dataset.theme = saved.theme
    }
    if (typeof saved.visualStyle === 'string' && SAFE_TOKEN.test(saved.visualStyle)) {
      root.dataset.visualStyle = saved.visualStyle
    }
  } catch {
    /* Storage unavailable or corrupt: keep the defaults from index.html. */
  }
}

/** The theme on screen, for what renders before the saved preferences are known. */
export function currentBootTheme(root: HTMLElement = document.documentElement): Theme {
  return root.dataset.theme ?? DEFAULT_PREFERENCES.uiTheme
}

/**
 * Gives the native window the theme's background, so a resize or a reload shows that colour
 * instead of the black set in tauri.conf.json. Themes whose background is not a plain hex colour
 * keep the default.
 */
export function syncWindowBackground(root: HTMLElement = document.documentElement): void {
  const background = getComputedStyle(root).getPropertyValue('--bg').trim()
  if (!HEX_COLOR.test(background)) return
  setWindowBackground(background).catch(() => undefined)
}

export function rememberBootAppearance(appearance: BootAppearance): void {
  syncWindowBackground()
  try {
    localStorage.setItem(BOOT_APPEARANCE_KEY, JSON.stringify(appearance))
  } catch {
    /* Best effort only. */
  }
}
