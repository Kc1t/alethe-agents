import type { Theme } from './types'

export type ThemeSync = {
  followSystem: boolean
  light: Theme
  dark: Theme
}

export const DEFAULT_THEME_SYNC: ThemeSync = {
  followSystem: false,
  light: 'elite-original',
  dark: 'elite-pure-black',
}
