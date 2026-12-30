/** The squares wait this long, so a start that is already quick never shows them. */
export const BOOT_ENTRANCE_DELAY_MS = 200

/** One turn of a square: lights up, shows its logo and goes away. */
export const BOOT_WAVE_CYCLE_MS = 2000

/** Delay of the wave for each square of distance from the middle. */
export const BOOT_WAVE_STEP_MS = 75

/** The wave gets weaker with the distance, down to a floor. */
export const BOOT_FADE_PER_SQUARE = 0.068
export const BOOT_MIN_OPACITY = 0.34

/**
 * Which squares carry a logo, as positions in SQUARE_LOGOS written in base 16. The map repeats over
 * the window, and no logo touches another one. The Mac app has the same map.
 */
export const BOOT_LOGO_MAP: readonly string[] = [
  '1.a.6.9...7.5..0..',
  '........3.........',
  '....0.4....6.2.1..',
  '.2................',
  '.......5.a.1..8.7.',
  '9.5..8............',
  '.......2.0..9.4...',
  '.3..............a.',
  '...5..1..3.6.7....',
  '..................',
]
/** The character of the map that falls on the middle square. */
export const BOOT_LOGO_MAP_MIDDLE = { x: 8, y: 4 } as const
