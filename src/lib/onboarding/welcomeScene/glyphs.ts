/** Characters that stand for shapes: the closest one to a small piece of a drawing is picked. */

export const SCENE_FONT = "'Cascadia Mono', Menlo, Consolas, monospace"

const GLYPHS = ' .\'`,:;-_~=+*^"!|/\\()[]{}<>?7LTJYVvxoO0csznuwmaedbqpkhXZUNHKAEBDQGRSP#%&$@MW'
const ZONES = 6
const SAMPLE = 6

export type GlyphReader = (zones: readonly number[]) => string

export const clamp = (value: number, low = 0, high = 1): number =>
  Math.min(high, Math.max(low, value))

export const easeOut = (progress: number): number => 1 - Math.pow(1 - clamp(progress), 3)

/** The same number for the same input, so a scene can look random and still repeat. */
export function noise(a: number, b = 0): number {
  const value = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
  return value - Math.floor(value)
}

export function createSheet(
  width: number,
  height: number,
): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  const context = canvas.getContext('2d', { willReadFrequently: true })
  return context ? [canvas, context] : null
}

/** How much ink a drawn character has in each of its six zones, two across and three down. */
function inkByZone(context: CanvasRenderingContext2D, width: number, height: number): number[] {
  const { data } = context.getImageData(0, 0, width, height)
  const ink = Array<number>(ZONES).fill(0)
  const count = Array<number>(ZONES).fill(0)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const zone = Math.floor((x * 2) / width) + 2 * Math.floor((y * 3) / height)
      ink[zone] += data[(y * width + x) * 4 + 3] / 255
      count[zone]++
    }
  }
  return ink.map((sum, zone) => sum / count[zone])
}

/** Measures every character once, then answers with the one closest to six measured zones. */
export function createGlyphReader(
  cellWidth: number,
  cellHeight: number,
  fontSize: number,
): GlyphReader {
  const sheet = createSheet(cellWidth * SAMPLE, cellHeight * SAMPLE)
  if (!sheet) return () => ' '
  const [canvas, context] = sheet
  context.font = `700 ${fontSize * SAMPLE}px ${SCENE_FONT}`
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  const shapes = [...GLYPHS].map((glyph) => {
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.fillText(glyph, canvas.width / 2, canvas.height / 2 + SAMPLE * 0.4)
    return { glyph, ink: inkByZone(context, canvas.width, canvas.height) }
  })
  const most = Array.from({ length: ZONES }, (_, zone) =>
    Math.max(0.001, ...shapes.map(({ ink }) => ink[zone])),
  )
  for (const { ink } of shapes) ink.forEach((value, zone) => (ink[zone] = value / most[zone]))

  const known = new Map<number, string>()
  return (zones) => {
    let key = 0
    for (const value of zones) key = key * 6 + Math.round(clamp(value) * 5)
    const seen = known.get(key)
    if (seen !== undefined) return seen
    let best = ' '
    let least = Infinity
    for (const { glyph, ink } of shapes) {
      let distance = 0
      for (let zone = 0; zone < ZONES; zone++) distance += (ink[zone] - clamp(zones[zone])) ** 2
      if (distance < least) {
        least = distance
        best = glyph
      }
    }
    known.set(key, best)
    return best
  }
}

export type NameShape = {
  height: number
  width: number
  /** From the start of one letter to the start of the next. */
  step: number
  /** How much ink there is at a point of the name, from 0 to 1. */
  at: (x: number, y: number) => number
}

const NAME = 'ALETHE'
const NAME_SCALE = 2

/** The name of the app drawn with straight strokes, to be read as characters. */
export function createNameShape(height: number): NameShape {
  const tall = height * NAME_SCALE
  const stroke = tall * 0.19
  const wide = tall * 0.74
  const step = wide + tall * 0.2
  const total = step * NAME.length - tall * 0.2
  const shape = { height, width: total / NAME_SCALE, step: step / NAME_SCALE }
  const sheet = createSheet(total + 4, tall + 4)
  if (!sheet) return { ...shape, at: () => 0 }
  const [canvas, context] = sheet
  const bar = (x: number, y: number, width: number, high: number) =>
    context.fillRect(x, y, width, high)
  const letters: Record<string, (x: number) => void> = {
    A: (x) => {
      const middle = x + wide / 2
      const tip = stroke * 0.62
      const points = [
        [middle - tip, 0],
        [middle + tip, 0],
        [x + wide + stroke * 0.12, tall],
        [x + wide - stroke * 1.12, tall],
        [middle, stroke * 1.5],
        [x + stroke * 1.12, tall],
        [x - stroke * 0.12, tall],
      ]
      context.beginPath()
      for (const [px, py] of points) context.lineTo(px, py)
      context.fill()
      bar(x + wide * 0.27, tall * 0.62, wide * 0.46, stroke * 0.8)
    },
    L: (x) => {
      bar(x, 0, stroke, tall)
      bar(x, tall - stroke, wide * 0.94, stroke)
    },
    E: (x) => {
      bar(x, 0, stroke, tall)
      bar(x, 0, wide * 0.94, stroke)
      bar(x, (tall - stroke) / 2, wide * 0.8, stroke)
      bar(x, tall - stroke, wide * 0.94, stroke)
    },
    T: (x) => {
      bar(x, 0, wide, stroke)
      bar(x + (wide - stroke) / 2, 0, stroke, tall)
    },
    H: (x) => {
      bar(x, 0, stroke, tall)
      bar(x + wide - stroke, 0, stroke, tall)
      bar(x, (tall - stroke) / 2, wide, stroke)
    },
  }
  ;[...NAME].forEach((letter, index) => letters[letter](index * step))
  const { width: columns, height: rows } = canvas
  const { data } = context.getImageData(0, 0, columns, rows)
  return {
    ...shape,
    at: (x, y) => {
      const column = Math.round(x * NAME_SCALE)
      const row = Math.round(y * NAME_SCALE)
      if (column < 0 || row < 0 || column >= columns || row >= rows) return 0
      return data[(row * columns + column) * 4 + 3] / 255
    },
  }
}
