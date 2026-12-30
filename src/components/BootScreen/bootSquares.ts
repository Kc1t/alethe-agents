import type { BuiltinAgentType } from '../../lib/types'
import { SQUARE_LOGOS, SQUARE_PITCH_PX, SQUARE_SIZE_PX } from '../HomeView/homeSquares.constants'
import {
  BOOT_FADE_PER_SQUARE,
  BOOT_LOGO_MAP,
  BOOT_LOGO_MAP_MIDDLE,
  BOOT_MIN_OPACITY,
  BOOT_WAVE_STEP_MS,
} from './bootScreen.constants'

export type BootSquare = {
  x: number
  y: number
  logo: BuiltinAgentType | null
  delayMs: number
  strength: number
}

const LOGO_MAP_RADIX = 16

function range(aside: number): number[] {
  return Array.from({ length: aside * 2 + 1 }, (_, index) => index - aside)
}

function wrap(value: number, length: number): number {
  return ((value % length) + length) % length
}

/** Squares needed on each side of the middle one to reach the edges of a window this long. */
export function squaresAside(windowPx: number): number {
  return Math.max(0, Math.ceil((windowPx - SQUARE_SIZE_PX) / 2 / SQUARE_PITCH_PX))
}

export function bootLogo(x: number, y: number): BuiltinAgentType | null {
  const row = BOOT_LOGO_MAP[wrap(y + BOOT_LOGO_MAP_MIDDLE.y, BOOT_LOGO_MAP.length)]
  const index = Number.parseInt(row[wrap(x + BOOT_LOGO_MAP_MIDDLE.x, row.length)], LOGO_MAP_RADIX)
  return SQUARE_LOGOS[index] ?? null
}

/** Row by row from the top left; what grows with the distance to the middle makes the wave. */
export function bootSquares(columnsAside: number, rowsAside: number): BootSquare[] {
  return range(rowsAside).flatMap((y) =>
    range(columnsAside).map((x) => {
      const distance = Math.hypot(x, y)
      return {
        x,
        y,
        logo: bootLogo(x, y),
        delayMs: Math.round(distance * BOOT_WAVE_STEP_MS),
        strength: Math.max(BOOT_MIN_OPACITY, 1 - distance * BOOT_FADE_PER_SQUARE),
      }
    }),
  )
}
