import sprites from './sprites.json'
import type { SceneColors } from './stage'

/** Alethe's movements, exported from her game. Each frame is rows of one letter per point. */
export type HeroClip = 'idle' | 'hop' | 'land' | 'wave' | 'sit'

type Paint = Record<string, string>
type Clip = { ax: number; ay: number; frames: string[] }
type AgentSprite = {
  name: string
  color: string
  size: number
  rows: string
  paint: Paint
  /** The same logo with its eyes closed, for the ones that have eyes. */
  closed?: string
}

export const HERO_PAINT: Paint = sprites.ink
export const HERO_CLIPS: Record<HeroClip, Clip> = sprites.clips
/** The logos the app already uses, one point per character. */
export const AGENT_SPRITES = sprites.agents as unknown as AgentSprite[]

/** Logos made for a dark background, as their makers draw them on a light one. */
const ON_LIGHT: Paint = { '#f0eded': '#211e1e', '#5b5654': '#cfcecd', '#e6edf3': '#1f2328' }

function channels(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1, 7), 16)
  return [value >> 16, (value >> 8) & 255, value & 255]
}

/** `amount` of `to` over `from`, both as `#rrggbb`. */
export function mixColors(from: string, to: string, amount: number): string {
  const target = channels(to)
  const mixed = channels(from).map((value, i) => Math.round(value + (target[i] - value) * amount))
  return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

function brightness(hex: string): number {
  const [red, green, blue] = channels(hex)
  return (red * 0.3 + green * 0.59 + blue * 0.11) / 255
}

export type AgentPaint = { awake: Paint; asleep: Paint; color: string }

export function agentPaints(colors: SceneColors): AgentPaint[] {
  const light = brightness(colors.background) > 0.5
  const own = (hex: string) => (light ? (ON_LIGHT[hex] ?? hex) : hex)
  return AGENT_SPRITES.map(({ paint, color }) => {
    const entries = Object.entries(paint)
    return {
      color: own(color),
      awake: Object.fromEntries(entries.map(([key, hex]) => [key, own(hex)])),
      asleep: Object.fromEntries(
        entries.map(([key, hex]) => [
          key,
          mixColors(colors.background, colors.text, 0.12 + brightness(hex) * 0.25),
        ]),
      ),
    }
  })
}
