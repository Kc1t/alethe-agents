import { clamp, easeOut, noise } from './glyphs'
import type { Stage } from './stage'

type Drop = { x: number; y: number; time: number; power: number }

export type River = {
  draw: () => void
  splash: (x: number, y: number) => void
  /** The pointer over the water leaves a trail of small drops. */
  touch: (x: number, y: number) => void
}

const DROP_LIFE = 3.6
const RING_SPEED = 62
const RING_WIDTH = 26

/** The name comes up from the Lethe, the river her name is about, and the water mirrors it. */
export function createRiver(stage: Stage, letterHeight: number, sky: number): River {
  const { colors, width, height } = stage
  const name = stage.name(letterHeight)
  const left = (width - name.width) / 2
  const line = sky + letterHeight + 5
  const drops: Drop[] = []
  let nextDrop = 3.2

  const push = (x: number, y: number): number => {
    let sum = 0
    for (const drop of drops) {
      const age = stage.time - drop.time
      const edge = Math.hypot(x - drop.x, (y - drop.y) * 2.4) - age * RING_SPEED
      if (Math.abs(edge) >= RING_WIDTH) continue
      const fade = Math.exp(-age * 1.5) * (1 - Math.abs(edge) / RING_WIDTH)
      sum += Math.sin(edge * 0.34) * fade * drop.power
    }
    return sum
  }

  const draw = () => {
    const { time, flow, rush } = stage
    if (time > nextDrop) {
      const x = left + noise(nextDrop) * name.width
      drops.push({ x, y: line + 5 + noise(nextDrop, 2) * 18, time, power: 1 })
      nextDrop = time + (2.4 + noise(time) * 2.2) * (1 - rush * 0.7)
    }
    while (drops.length > 0 && time - drops[0].time > DROP_LIFE) drops.shift()

    const under = 1 - easeOut((time * 2.4 - 0.5) / 2.2)
    const sink = under * (letterHeight + 6)
    const sweep = ((time - 3.4) % (6.5 - Math.round(rush) * 3.5)) * 150 - 40
    const lift = (x: number) =>
      Math.sin(time * 1.15 + Math.floor((x - left) / name.step) * 0.75) * 1.5

    stage.eachCell((column, row, x, y, zones) => {
      const near = push(x, y)
      if (y < line) {
        let ink = 0
        for (let zone = 0; zone < zones.length; zone++) {
          const [zoneX, zoneY] = stage.zoneAt(x, y, zone)
          const fromTop = zoneY - (line - 4 - letterHeight) - lift(zoneX) - sink + near
          zones[zone] = zoneY > line ? 0 : name.at(zoneX - left + near * 1.6, fromTop)
          ink += zones[zone]
        }
        if (ink < 0.35) return
        const glow = x - (line - y) * 0.5 - sweep
        const lit = glow > 0 && glow < 26
        stage.put(column, row, stage.read(zones), lit ? colors.accent : colors.text)
        return
      }
      const depth = (y - line) / (height - line)
      const wave =
        Math.sin(y * 0.42 - flow * 2.1 + x * 0.035) * (1.5 + depth * 7) +
        Math.sin(x * 0.09 + flow * 1.3 + row) * 2 +
        near * 9
      const mirrored = letterHeight - (y - line) * 1.15 + lift(x) + 4 - sink * 0.8 + near * 3
      if (name.at(x - left + wave, mirrored) * (1 - depth * 0.55) > 0.42) {
        const glyph = '=~-≈'[(column + row + Math.floor(flow * 3 + noise(column, row) * 4)) % 4]
        stage.put(column, row, glyph, depth < 0.36 ? colors.accent : colors.deep)
        return
      }
      const current =
        Math.sin(x * 0.05 + flow * 0.9 + row * 1.9) +
        Math.sin(x * 0.021 - flow * 0.55 + row * 3.1) +
        rush * 0.45 +
        near * 1.6
      if (current <= 0.78) return
      const glyph = current > 1.5 ? '~' : current > 1.1 ? '-' : '.'
      stage.put(column, row, glyph, current > 1.5 ? colors.dim : colors.faint)
    })
  }

  return {
    draw,
    splash: (x, y) => drops.push({ x, y, time: stage.time, power: 1.3 }),
    touch: (x, y) => {
      const last = drops[drops.length - 1]
      if (last && stage.time - last.time <= 0.12) return
      drops.push({ x: clamp(x, 0, width), y: Math.max(y, line + 4), time: stage.time, power: 0.8 })
    },
  }
}
