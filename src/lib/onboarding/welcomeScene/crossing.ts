import { clamp, noise } from './glyphs'
import { createRiver } from './river'
import { AGENT_SPRITES, agentPaints, HERO_CLIPS, HERO_PAINT, type HeroClip } from './sprites'
import type { Pose, Stage } from './stage'

type Stop = { x: number; kind: number; wokeAt: number | null; hitAt: number }
type Spark = { x: number; y: number; vx: number; vy: number; time: number; kind: number }

const STARTS_AT = 0.7
const AIR = 0.34
const REST = 0.08
const REST_AT_THE_END = 1.1
const WAVE_UNTIL = 1.7
const SIT_AFTER = 2
const CODE = '{}<>=/;+*01'
const GRAVITY = 190

const spring = (age: number, size: number): number =>
  age < 0 || age > 1.6 ? 0 : size * Math.exp(-age * 4) * Math.cos(age * 13)

export type Scene = { draw: () => void; touch: (x: number, y: number) => void }

/** Alethe crosses the river hopping on the agents, and each one she steps on wakes up. */
export function createCrossing(stage: Stage): Scene {
  const { width, height, colors } = stage
  const scale = height / 144
  const base = height - 6 * scale
  const river = createRiver(stage, Math.min(height * 0.31, (width - 40) / 5.5), 3 * scale)
  const paints = agentPaints(colors)
  const stops: Stop[] = AGENT_SPRITES.map((_, kind) => ({
    x: width * (0.1 + 0.2 * kind),
    kind,
    wokeAt: null,
    hitAt: -9,
  }))
  const last = stops.length - 1
  const sparks: Spark[] = []
  // `at` is the agent under her feet, and -1 while she still comes from outside.
  const hop = { at: -1, from: -1, to: 0, startedAt: STARTS_AT, way: 1 }

  const tallOf = ({ kind }: Stop) =>
    AGENT_SPRITES[kind].rows.split('/').length * AGENT_SPRITES[kind].size * stage.unit
  const squashOf = (stop: Stop) => clamp(spring(stage.time - stop.hitAt, 0.3), 0, 0.3)
  const footOf = (stop: Stop, index: number) =>
    base +
    Math.sin(stage.time * 1.5 + index * 1.3) * 1.6 * scale +
    spring(stage.time - stop.hitAt, 8 * scale)
  const topOf = (index: number) =>
    footOf(stops[index], index) - tallOf(stops[index]) * (1 - squashOf(stops[index]))

  const hero = (clip: HeroClip, progress: number, pose: Pose) => {
    const { frames, ax, ay } = HERO_CLIPS[clip]
    const frame = clamp(Math.floor(progress * frames.length), 0, frames.length - 1)
    const figure = { rows: frames[frame], paint: HERO_PAINT, ax, ay, tone: 0.8 }
    stage.figure({ ...figure, id: `${clip}${frame}` }, pose)
  }

  const land = (index: number) => {
    const stop = stops[index]
    const { time } = stage
    hop.at = index
    stop.hitAt = time
    stop.wokeAt ??= time
    river.splash(stop.x, base - 4)
    for (let i = 0; i < 7; i++) {
      const vx = (noise(time, i) - 0.5) * 120
      const vy = -40 - noise(i, time) * 70
      sparks.push({ x: stop.x, y: base - tallOf(stop), vx, vy, time, kind: stop.kind })
    }
  }

  const nearestToPointer = (): number | null => {
    const { pointer } = stage
    if (!pointer) return null
    const distance = (index: number) => Math.abs(stops[index].x - pointer.x)
    return stops.reduce((best, _, index) => (distance(index) < distance(best) ? index : best), 0)
  }

  const atTheEnd = () =>
    !stage.pointer && (hop.at === 0 || hop.at === last) && stops[last].wokeAt !== null

  /** Moves her on, and answers with how far she is into the hop. */
  const advance = (): number => {
    const air = AIR / (1 + stage.rush * 0.35)
    const progress = (stage.time - hop.startedAt) / air
    if (progress >= 1 && hop.at !== hop.to) land(hop.to)
    const rest = (atTheEnd() ? REST_AT_THE_END : REST) / (1 + stage.rush)
    if (progress * air <= air + rest) return progress
    const target = nearestToPointer()
    if (target === hop.at) {
      hop.from = hop.to = hop.at
      return 1
    }
    if (target !== null) hop.way = Math.sign(target - hop.at)
    else if (hop.at + hop.way < 0 || hop.at + hop.way > last) hop.way = -hop.way
    hop.from = hop.at
    hop.to = hop.at + hop.way
    hop.startedAt = stage.time
    return 0
  }

  const drawAgents = () => {
    const { time } = stage
    stops.forEach((stop, index) => {
      const { name, rows, closed, size } = AGENT_SPRITES[stop.kind]
      const { awake, asleep, color } = paints[stop.kind]
      const isAwake = stop.wokeAt !== null
      // The cursor of Codex blinks like a cursor, and the others blink like eyes.
      const blinks = name === 'codex' ? time % 1.1 > 0.7 : (time + index * 1.3) % 3.4 < 0.14
      const shut = closed !== undefined && (!isAwake || blinks)
      const id = `${name}${isAwake ? 'Awake' : 'Asleep'}${shut ? 'Shut' : ''}`
      const figure = { id, rows: shut ? closed : rows, paint: isAwake ? awake : asleep, size }
      stage.figure(figure, { x: stop.x, y: footOf(stop, index), squash: squashOf(stop) })

      const top = footOf(stop, index) - tallOf(stop)
      if (!isAwake) {
        const x = stop.x + 15 * scale + Math.sin(time * 2 + index) * 2
        stage.say('z', x, top - 3 - ((time * 7 + index * 5) % 12), colors.dim, 8 * scale)
        return
      }
      const beat = time * 1.4 + index * 1.7
      if (Math.floor(beat) % 4 !== 0) return
      const glyph = CODE[Math.floor(noise(Math.floor(time * 1.4), index) * CODE.length)]
      const y = top + tallOf(stop) * 0.4 - (beat % 1) * 14 * scale
      stage.say(glyph, stop.x + 25 * scale, y, color, 9 * scale)
    })
  }

  const drawSparks = () => {
    while (sparks.length > 0 && stage.time - sparks[0].time > 0.5) sparks.shift()
    for (const { x, y, vx, vy, time, kind } of sparks) {
      const age = stage.time - time
      const fall = vy * age + GRAVITY * age * age
      stage.say('*', x + vx * age * scale, y + fall * scale, paints[kind].color, 8 * scale)
    }
  }

  const drawHero = (progress: number) => {
    const flip = hop.way < 0
    if (progress < 1 && hop.from !== hop.to) {
      const fromX = hop.from < 0 ? -30 * scale : stops[hop.from].x
      const fromY = hop.from < 0 ? base - tallOf(stops[0]) : topOf(hop.from)
      const x = fromX + (stops[hop.to].x - fromX) * progress
      const y =
        fromY + (topOf(hop.to) - fromY) * progress - Math.sin(progress * Math.PI) * 30 * scale
      hero('hop', progress, { x, y, flip })
      return
    }
    const pose = { x: stops[hop.at].x, y: topOf(hop.at), flip }
    const still = stage.time - hop.startedAt - AIR
    const greets = stage.pointer !== null || atTheEnd()
    if (greets && still > 0.12 && still < WAVE_UNTIL) hero('wave', (still * 1.9) % 1, pose)
    else if (stage.pointer && still > SIT_AFTER) hero('sit', (still * 0.6) % 1, pose)
    else if (still < 0.45)
      hero('land', still < 0.1 ? still / 0.24 : 0.43 + (still - 0.1) * 1.6, pose)
    else hero('idle', (stage.time / 1.7) % 1, pose)
  }

  return {
    touch: river.touch,
    draw: () => {
      river.draw()
      const progress = stage.time < STARTS_AT ? 0 : advance()
      drawAgents()
      drawSparks()
      if (stage.time >= STARTS_AT) drawHero(progress)
    },
  }
}
