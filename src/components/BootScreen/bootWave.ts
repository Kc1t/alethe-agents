import { BOOT_WAVE_CYCLE_MS } from './bootScreen.constants'

export type SquareLook = {
  opacity: number
  scale: number
  /** How much of the square is the light of the wave, from 0 to 1. */
  light: number
  logoOpacity: number
  logoScale: number
}

type Stop = readonly [at: number, value: number]

/** Close to CSS `ease-out`, without solving its curve for every square of every frame. */
const EASE_OUT_POWER = 1.7

const LOGO_OPACITY = 0.9
const OPACITY: readonly Stop[] = [
  [0, 0],
  [0.12, 1],
  [0.48, 1],
  [0.78, 0],
]
const SCALE: readonly Stop[] = [
  [0, 0.6],
  [0.12, 1],
  [0.48, 1],
  [0.78, 0.92],
]
const LIGHT: readonly Stop[] = [
  [0.08, 1],
  [0.3, 0],
]
const LOGO_SHOWN: readonly Stop[] = [
  [0.1, 0],
  [0.28, LOGO_OPACITY],
]
const LOGO_SCALE: readonly Stop[] = [
  [0.1, 0.5],
  [0.28, 1],
]

export const STILL_LOOK: SquareLook = {
  opacity: 1,
  scale: 1,
  light: 0,
  logoOpacity: LOGO_OPACITY,
  logoScale: 1,
}

function valueAt(stops: readonly Stop[], progress: number): number {
  const next = stops.findIndex(([at]) => progress < at)
  if (next === 0) return stops[0][1]
  if (next === -1) return stops[stops.length - 1][1]
  const [from, start] = stops[next - 1]
  const [to, end] = stops[next]
  const eased = 1 - (1 - (progress - from) / (to - from)) ** EASE_OUT_POWER
  return start + (end - start) * eased
}

/** What a square looks like this long after the wave reached it; null while it is not there. */
export function squareLook(sinceMs: number): SquareLook | null {
  if (sinceMs <= 0) return null
  const progress = (sinceMs % BOOT_WAVE_CYCLE_MS) / BOOT_WAVE_CYCLE_MS
  const opacity = valueAt(OPACITY, progress)
  if (opacity === 0) return null
  return {
    opacity,
    scale: valueAt(SCALE, progress),
    light: valueAt(LIGHT, progress),
    logoOpacity: valueAt(LOGO_SHOWN, progress),
    logoScale: valueAt(LOGO_SCALE, progress),
  }
}
