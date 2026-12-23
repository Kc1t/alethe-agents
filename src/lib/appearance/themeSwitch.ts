/** How long the root keeps `data-theme-switching`: the 0.18 s colour transition plus a margin. */
export const THEME_SWITCH_MS = 250

let clearTimer: number | null = null

/**
 * Lets the palette ease for a moment: motion.css transitions colours only while the root carries
 * `data-theme-switching`. Call it right before the theme or visual style changes.
 */
export function markThemeSwitch(root: HTMLElement = document.documentElement): void {
  root.dataset.themeSwitching = ''
  if (clearTimer !== null) window.clearTimeout(clearTimer)
  clearTimer = window.setTimeout(() => {
    clearTimer = null
    delete root.dataset.themeSwitching
  }, THEME_SWITCH_MS)
}
