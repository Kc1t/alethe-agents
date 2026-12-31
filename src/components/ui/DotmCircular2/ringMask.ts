const RING_ORDER = new Map([
  [1, 0],
  [2, 1],
  [3, 2],
  [9, 3],
  [14, 4],
  [19, 5],
  [23, 6],
  [22, 7],
  [21, 8],
  [15, 9],
  [10, 10],
  [5, 11],
])

const GRID_SIZE = 5
const CENTER_INDEX = 12
const DOTS_PER_ARC = 3
const GLOW_RADIUS = 3
const GLOW_STRENGTH = 0.35
const STILL_FRAMES = 1

export const RING_FRAMES = 4
export const RING_STRIP_FRAMES = RING_FRAMES + STILL_FRAMES

export type RingMaskOptions = {
  size: number
  dotSize: number
  cellPadding: number
  bloom: boolean
  opacityBase: number
  opacityMid: number
  opacityPeak: number
}

export type RingMask = {
  image: string
  frameSize: number
  inset: number
}

const cache = new Map<string, RingMask>()

export function isOutsideRing(index: number): boolean {
  const row = Math.floor(index / GRID_SIZE)
  const col = index % GRID_SIZE
  const last = GRID_SIZE - 1
  return (row === 0 || row === last) && (col === 0 || col === last)
}

export function dotOpacity(
  index: number,
  frame: number,
  { opacityBase, opacityMid, opacityPeak }: RingMaskOptions,
): number {
  const order = RING_ORDER.get(index)
  if (order === undefined) return index === CENTER_INDEX ? opacityMid : opacityBase
  if (frame >= RING_FRAMES) return opacityMid
  const levels = [opacityPeak, opacityMid, opacityBase, opacityBase]
  return levels[(frame + Math.floor(order / DOTS_PER_ARC)) % RING_FRAMES]
}

function buildRingMask(options: RingMaskOptions): RingMask {
  const { size, dotSize, cellPadding, bloom, opacityMid } = options
  const track = Math.max((size - (GRID_SIZE - 1) * cellPadding) / GRID_SIZE, dotSize)
  const extent = GRID_SIZE * track + (GRID_SIZE - 1) * cellPadding
  const inset = bloom ? GLOW_RADIUS : 0
  const frameSize = extent + 2 * inset
  const radius = dotSize / 2
  const shapes: string[] = []

  for (let frame = 0; frame < RING_STRIP_FRAMES; frame++) {
    for (let index = 0; index < GRID_SIZE * GRID_SIZE; index++) {
      if (isOutsideRing(index)) continue
      const position = (cell: number) => inset + cell * (track + cellPadding) + track / 2
      const center = `cx='${frame * frameSize + position(index % GRID_SIZE)}' cy='${position(Math.floor(index / GRID_SIZE))}'`
      const opacity = dotOpacity(index, frame, options)
      if (bloom && opacity >= opacityMid) {
        const glow = opacity * GLOW_STRENGTH
        shapes.push(
          `<circle ${center} r='${radius + GLOW_RADIUS}' fill='url(#g)' opacity='${glow}'/>`,
        )
      }
      shapes.push(`<circle ${center} r='${radius}' opacity='${opacity}'/>`)
    }
  }

  const width = frameSize * RING_STRIP_FRAMES
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${width}' height='${frameSize}' viewBox='0 0 ${width} ${frameSize}'>` +
    `<radialGradient id='g'><stop/><stop offset='1' stop-opacity='0'/></radialGradient>` +
    `${shapes.join('')}</svg>`
  return { image: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`, frameSize, inset }
}

export function ringMask(options: RingMaskOptions): RingMask {
  const { size, dotSize, cellPadding, bloom, opacityBase, opacityMid, opacityPeak } = options
  const key = [size, dotSize, cellPadding, bloom, opacityBase, opacityMid, opacityPeak].join()
  let mask = cache.get(key)
  if (!mask) {
    mask = buildRingMask(options)
    cache.set(key, mask)
  }
  return mask
}
