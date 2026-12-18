import { isLightTheme } from '../../lib/appearance/themes'
import { themeContributions } from '../../lib/plugins/registry'
import type { BuiltinTheme, Theme } from '../../lib/types'
import type { FileLinkKind } from './terminalLinks'

export type LinkActionState = {
  text: string
  target: string
  kind: 'url' | 'path'
  fileKind?: FileLinkKind
  x: number
  y: number
}

// Keep ANSI text readable on light backgrounds while preserving agent hues.
const LIGHT_ANSI = {
  black: '#1f2328',
  red: '#c0392b',
  green: '#1a7f37',
  yellow: '#9a6700',
  blue: '#0969da',
  magenta: '#8250df',
  cyan: '#1b7c83',
  white: '#3d3d3d',
  brightBlack: '#52525b',
  brightRed: '#cf222e',
  brightGreen: '#1a7f37',
  brightYellow: '#b45309',
  brightBlue: '#0969da',
  brightMagenta: '#8250df',
  brightCyan: '#1b7c83',
  brightWhite: '#1f2328',
} as const

const DARK_THEME = {
  background: '#101114',
  foreground: '#f3f4f6',
  cursor: '#f3f4f6',
  selectionBackground: '#3b82f666',
} as const
const LIGHT_THEME = {
  background: '#fafafa',
  foreground: '#18181b',
  cursor: '#18181b',
  selectionBackground: '#3b82f655',
  ...LIGHT_ANSI,
  white: '#3f3f46',
  brightWhite: '#18181b',
} as const
const DRACULA_THEME = {
  background: '#282a36',
  foreground: '#f8f8f2',
  cursor: '#f8f8f2',
  selectionBackground: '#44475a',
  black: '#21222c',
  red: '#ff5555',
  green: '#50fa7b',
  yellow: '#f1fa8c',
  blue: '#bd93f9',
  magenta: '#ff79c6',
  cyan: '#8be9fd',
  white: '#f8f8f2',
  brightBlack: '#6272a4',
  brightRed: '#ff6e6e',
  brightGreen: '#69ff94',
  brightYellow: '#ffffa5',
  brightBlue: '#d6acff',
  brightMagenta: '#ff92df',
  brightCyan: '#a4ffff',
  brightWhite: '#ffffff',
} as const
const NORD_THEME = {
  background: '#2e3440',
  foreground: '#eceff4',
  cursor: '#eceff4',
  selectionBackground: '#4c566a',
} as const
const GRUVBOX_THEME = {
  background: '#282828',
  foreground: '#fbf1c7',
  cursor: '#fbf1c7',
  selectionBackground: '#665c54',
} as const
const SOLARIZED_THEME = {
  background: '#002b36',
  foreground: '#fdf6e3',
  cursor: '#fdf6e3',
  selectionBackground: '#073642',
} as const
const TOKYO_NIGHT_THEME = {
  background: '#1a1b26',
  foreground: '#c0caf5',
  cursor: '#c0caf5',
  selectionBackground: '#414868',
} as const
const VSCODE_THEME = {
  background: '#1e1e1e',
  foreground: '#cccccc',
  cursor: '#cccccc',
  selectionBackground: '#264f78',
  black: '#000000',
  red: '#cd3131',
  green: '#0dbc79',
  yellow: '#e5e510',
  blue: '#2472c8',
  magenta: '#bc3fbc',
  cyan: '#11a8cd',
  white: '#e5e5e5',
  brightBlack: '#666666',
  brightRed: '#f14c4c',
  brightGreen: '#23d18b',
  brightYellow: '#f5f543',
  brightBlue: '#3b8eea',
  brightMagenta: '#d670d6',
  brightCyan: '#29b8db',
  brightWhite: '#e5e5e5',
} as const
const MIN_DARK_THEME = {
  background: '#1f1f1f',
  foreground: '#fafafa',
  cursor: '#fafafa',
  selectionBackground: '#383838',
  black: '#1a1a1a',
  red: '#f97583',
  green: '#fafafa',
  yellow: '#ff9800',
  blue: '#d0d0d0',
  magenta: '#bdbdbd',
  cyan: '#9db1c5',
  white: '#bbbbbb',
  brightBlack: '#6b737c',
  brightRed: '#ff7a84',
  brightGreen: '#ffffff',
  brightYellow: '#ffab70',
  brightBlue: '#e0e0e0',
  brightMagenta: '#d0d0d0',
  brightCyan: '#9db1c5',
  brightWhite: '#fafafa',
} as const
const MIN_LIGHT_THEME = {
  background: '#ffffff',
  foreground: '#212121',
  cursor: '#212121',
  selectionBackground: '#eeeeee',
  black: '#212121',
  red: '#d32f2f',
  green: '#22863a',
  yellow: '#b45309',
  blue: '#1976d2',
  magenta: '#6f42c1',
  cyan: '#2b5581',
  white: '#3d3d3d',
  brightBlack: '#757575',
  brightRed: '#d32f2f',
  brightGreen: '#22863a',
  brightYellow: '#b45309',
  brightBlue: '#1976d2',
  brightMagenta: '#6f42c1',
  brightCyan: '#2b5581',
  brightWhite: '#212121',
} as const
const ELITE_ORIGINAL_THEME = {
  background: '#fbfafd',
  foreground: '#241c33',
  cursor: '#6157f0',
  selectionBackground: '#6157f033',
  ...LIGHT_ANSI,
  white: '#4a4160',
  brightWhite: '#241c33',
} as const
const ELITE_PURE_BLACK_THEME = {
  background: '#000000',
  foreground: '#ffffff',
  cursor: '#ffffff',
  selectionBackground: '#ffffff33',
} as const
const ELITE_INDIGO_THEME = {
  background: '#0c0c0c',
  foreground: '#f2f0ff',
  cursor: '#7d72ff',
  selectionBackground: '#7d72ff44',
} as const
const ELITE_BLUSH_THEME = {
  background: '#fff7f2',
  foreground: '#3b2a22',
  cursor: '#7a4a3a',
  selectionBackground: '#7a4a3a33',
  ...LIGHT_ANSI,
  white: '#5c4438',
  brightWhite: '#3b2a22',
} as const

const CATPPUCCIN_FRAPPE_THEME = {
  background: '#303446',
  foreground: '#c6d0f5',
  cursor: '#f2d5cf',
  selectionBackground: '#51576d',
  black: '#51576d',
  red: '#e78284',
  green: '#a6d189',
  yellow: '#e5c890',
  blue: '#8caaee',
  magenta: '#ca9ee6',
  cyan: '#81c8be',
  white: '#b5bfe2',
  brightBlack: '#626880',
  brightRed: '#e78284',
  brightGreen: '#a6d189',
  brightYellow: '#e5c890',
  brightBlue: '#8caaee',
  brightMagenta: '#ca9ee6',
  brightCyan: '#81c8be',
  brightWhite: '#c6d0f5',
} as const
const GRUVBOX_MATERIAL_THEME = {
  background: '#1d2021',
  foreground: '#d4be98',
  cursor: '#a89984',
  selectionBackground: '#3c3836',
  black: '#665c54',
  red: '#ea6962',
  green: '#a9b665',
  yellow: '#e78a4e',
  blue: '#7daea3',
  magenta: '#d3869b',
  cyan: '#89b482',
  white: '#d4be98',
  brightBlack: '#928374',
  brightRed: '#ea6962',
  brightGreen: '#a9b665',
  brightYellow: '#d8a657',
  brightBlue: '#7daea3',
  brightMagenta: '#d3869b',
  brightCyan: '#89b482',
  brightWhite: '#d4be98',
} as const

const XTERM_THEMES = {
  dark: DARK_THEME,
  light: LIGHT_THEME,
  dracula: DRACULA_THEME,
  nord: NORD_THEME,
  gruvbox: GRUVBOX_THEME,
  solarized: SOLARIZED_THEME,
  'tokyo-night': TOKYO_NIGHT_THEME,
  vscode: VSCODE_THEME,
  'min-dark': MIN_DARK_THEME,
  'min-light': MIN_LIGHT_THEME,
  'elite-original': ELITE_ORIGINAL_THEME,
  'elite-pure-black': ELITE_PURE_BLACK_THEME,
  'elite-indigo': ELITE_INDIGO_THEME,
  'elite-blush': ELITE_BLUSH_THEME,
  'catppuccin-frappe': CATPPUCCIN_FRAPPE_THEME,
  'gruvbox-material': GRUVBOX_MATERIAL_THEME,
} satisfies Record<BuiltinTheme, unknown>

/**
 * Palette for a plugin theme: the built-in base for its light/dark mode, with
 * the contribution's own `terminal` entries laid over it.
 */
function contributedXtermTheme(theme: Theme) {
  const contribution = themeContributions.get(theme)
  if (!contribution) return null
  const base = isLightTheme(theme) ? LIGHT_THEME : DARK_THEME
  return contribution.terminal ? { ...base, ...contribution.terminal } : base
}

export function getXtermTheme(theme: Theme) {
  return XTERM_THEMES[theme as BuiltinTheme] ?? contributedXtermTheme(theme) ?? DARK_THEME
}

// xterm.js paints these when a theme leaves an ANSI slot empty
const XTERM_DEFAULT_ANSI = {
  black: '#2e3436',
  red: '#cc0000',
  green: '#4e9a06',
  yellow: '#c4a000',
  blue: '#3465a4',
  magenta: '#75507b',
  cyan: '#06989a',
  white: '#d3d7cf',
  brightBlack: '#555753',
  brightRed: '#ef2929',
  brightGreen: '#8ae234',
  brightYellow: '#fce94f',
  brightBlue: '#729fcf',
  brightMagenta: '#ad7fa8',
  brightCyan: '#34e2e2',
  brightWhite: '#eeeeec',
} as const

export type TerminalPalette = Record<
  keyof typeof XTERM_DEFAULT_ANSI | 'background' | 'foreground',
  string
>

export function terminalPalette(theme: Theme): TerminalPalette {
  return { ...XTERM_DEFAULT_ANSI, ...getXtermTheme(theme) }
}

const LIGHT_MINIMUM_CONTRAST_RATIO = 4.5

// Cover 256-color and truecolor text using the same light-mode detection as plugin palettes.
export function getMinimumContrastRatio(theme: Theme): number | undefined {
  return isLightTheme(theme) ? LIGHT_MINIMUM_CONTRAST_RATIO : undefined
}
