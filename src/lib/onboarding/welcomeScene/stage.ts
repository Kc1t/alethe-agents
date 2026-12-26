import {
  clamp,
  createGlyphReader,
  createNameShape,
  type GlyphReader,
  type NameShape,
  SCENE_FONT,
} from './glyphs'

export type SceneColors = {
  background: string
  text: string
  accent: string
  deep: string
  dim: string
  faint: string
}

export type Figure = {
  /** Names the drawing, which is kept after the first time. */
  id: string
  /** Rows of one letter per point, split by `/`: `.` is empty and `-` hides what is behind. */
  rows: string
  paint: Record<string, string>
  size?: number
  /** The point of the drawing that lands on `x`, `y`; the middle of its base when missing. */
  ax?: number
  ay?: number
  tone?: number
}

export type Pose = { x: number; y: number; flip?: boolean; squash?: number }

/** What a scene draws with. Sizes are in CSS pixels. */
export type Stage = {
  readonly width: number
  readonly height: number
  /** The side of one point of a figure. */
  readonly unit: number
  readonly colors: SceneColors
  /** Seconds the scene has been playing. */
  time: number
  /** Like `time`, but faster while an agent works. */
  flow: number
  /** From 0 to 1, how much an agent is working. */
  rush: number
  pointer: { x: number; y: number } | null
  readonly read: GlyphReader
  readonly name: (height: number) => NameShape
  /** Runs for every character cell with its middle and a place to put its six zones. */
  eachCell: (
    run: (column: number, row: number, x: number, y: number, zones: number[]) => void,
  ) => void
  zoneAt: (x: number, y: number, zone: number) => [number, number]
  put: (column: number, row: number, glyph: string, color: string) => void
  say: (text: string, x: number, y: number, color: string, size: number) => void
  figure: (figure: Figure, pose: Pose) => void
}

/** The size the scenes were drawn for; everything else is measured against it. */
const DESIGN_HEIGHT = 144
const DESIGN_WIDTH = 340
const UNIT = 2.7
const CELL_FONT = 6.5
const TEXTURE = '#@%&8'

type Drawn = {
  ink: HTMLCanvasElement
  hole: HTMLCanvasElement
  dot: number
  columns: number
  rows: number
}

/** Draws a figure once, made of characters, next to the hole it leaves in what is behind it. */
function drawFigure({ rows, paint, tone = 0.62 }: Figure, dot: number): Drawn | null {
  const list = rows.split('/')
  const columns = list[0].length
  const sheet = () => {
    const canvas = document.createElement('canvas')
    canvas.width = columns * dot
    canvas.height = list.length * dot
    return canvas
  }
  const ink = sheet()
  const hole = sheet()
  const front = ink.getContext('2d')
  const back = hole.getContext('2d')
  if (!front || !back) return null
  front.font = `700 ${dot * 1.5}px ${SCENE_FONT}`
  front.textAlign = 'center'
  front.textBaseline = 'middle'
  list.forEach((line, row) =>
    [...line].forEach((point, column) => {
      if (point === '.') return
      back.fillRect(column * dot, row * dot, dot, dot)
      if (point === '-') return
      front.fillStyle = paint[point]
      front.globalAlpha = tone
      front.fillRect(column * dot, row * dot, dot, dot)
      front.globalAlpha = 1
      const glyph = TEXTURE[(column * 7 + row * 3) % TEXTURE.length]
      front.fillText(glyph, (column + 0.5) * dot, (row + 0.54) * dot)
    }),
  )
  return { ink, hole, dot, columns, rows: list.length }
}

/** Prepares a canvas for its current size. */
export function createStage(canvas: HTMLCanvasElement, colors: SceneColors): Stage | null {
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  const context = canvas.getContext('2d')
  if (!context || width === 0 || height === 0) return null
  const density = Math.max(2, window.devicePixelRatio || 1)
  canvas.width = Math.round(width * density)
  canvas.height = Math.round(height * density)
  context.setTransform(density, 0, 0, density, 0, 0)
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  const cellFont = `700 ${CELL_FONT}px ${SCENE_FONT}`
  context.font = cellFont

  const cellWidth = CELL_FONT * 0.6
  const cellHeight = CELL_FONT * 1.08
  const columns = Math.floor(width / cellWidth)
  const rows = Math.floor(height / cellHeight)
  const zones = Array<number>(6).fill(0)
  const unit = Math.min(height / DESIGN_HEIGHT, width / DESIGN_WIDTH) * UNIT
  const figures = new Map<string, Drawn | null>()
  const snap = (value: number) => Math.round(value * density) / density

  return {
    width,
    height,
    unit,
    colors,
    time: 0,
    flow: 0,
    rush: 0,
    pointer: null,
    read: createGlyphReader(cellWidth, cellHeight, CELL_FONT),
    name: createNameShape,
    eachCell: (run) => {
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          run(column, row, (column + 0.5) * cellWidth, (row + 0.5) * cellHeight, zones)
        }
      }
    },
    zoneAt: (x, y, zone) => [
      x + ((zone % 2) - 0.5) * cellWidth * 0.5,
      y + (Math.floor(zone / 2) - 1) * cellHeight * 0.33,
    ],
    put: (column, row, glyph, color) => {
      if (glyph === ' ') return
      if (context.fillStyle !== color) context.fillStyle = color
      context.fillText(glyph, (column + 0.5) * cellWidth, (row + 0.54) * cellHeight)
    },
    say: (text, x, y, color, size) => {
      context.font = `700 ${size}px ${SCENE_FONT}`
      context.fillStyle = color
      context.fillText(text, x, y)
      context.font = cellFont
    },
    figure: (figure, { x, y, flip = false, squash = 0 }) => {
      let drawn = figures.get(figure.id)
      if (drawn === undefined) {
        const dot = Math.max(2, Math.round(unit * (figure.size ?? 1) * density))
        drawn = drawFigure(figure, dot)
        figures.set(figure.id, drawn)
      }
      if (!drawn) return
      const dot = drawn.dot / density
      const stretch = 1 - clamp(squash, 0, 0.9)
      const left = -(figure.ax ?? drawn.columns / 2) * dot
      const top = -(figure.ay ?? drawn.rows) * dot * stretch
      const wide = drawn.columns * dot
      const high = drawn.rows * dot * stretch
      context.save()
      context.translate(snap(x), snap(y))
      if (flip) context.scale(-1, 1)
      context.globalCompositeOperation = 'destination-out'
      context.drawImage(drawn.hole, left, top, wide, high)
      context.globalCompositeOperation = 'source-over'
      context.drawImage(drawn.ink, left, top, wide, high)
      context.restore()
    },
  }
}
