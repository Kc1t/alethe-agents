import type { BuiltinAgentType } from '../../lib/types'
import { SQUARE_LOGO_PX, SQUARE_PITCH_PX, SQUARE_SIZE_PX } from '../HomeView/homeSquares.constants'
import type { BootSquare } from './bootSquares'
import type { SquareLook } from './bootWave'

const SQUARE_RADIUS_PX = 20

export type BootLogos = ReadonlyMap<BuiltinAgentType, HTMLImageElement>
export type BootPaint = { square: string; light: string; logos: BootLogos }

/** Draws a square around the origin of the context. */
export function drawBootSquare(
  context: CanvasRenderingContext2D,
  { logo, strength }: BootSquare,
  look: SquareLook,
  paint: BootPaint,
): void {
  const opacity = look.opacity * strength
  const light = opacity * look.light
  const half = SQUARE_SIZE_PX / 2
  context.scale(look.scale, look.scale)
  context.beginPath()
  context.roundRect(-half, -half, SQUARE_SIZE_PX, SQUARE_SIZE_PX, SQUARE_RADIUS_PX)
  // Two coats that add up to one square of this opacity, part gray and part light.
  if (light < opacity) {
    context.globalAlpha = (opacity - light) / (1 - light)
    context.fillStyle = paint.square
    context.fill()
  }
  if (light > 0) {
    context.globalAlpha = light
    context.fillStyle = paint.light
    context.fill()
  }
  const image = logo && look.logoOpacity > 0 ? paint.logos.get(logo) : undefined
  if (!image?.complete || !image.naturalWidth) return
  const side = SQUARE_LOGO_PX * look.logoScale
  context.globalAlpha = opacity * look.logoOpacity
  context.drawImage(image, -side / 2, -side / 2, side, side)
}

/** Draws the whole window: `lookOf` says what each square looks like at this moment. */
export function drawBootWave(
  context: CanvasRenderingContext2D,
  squares: readonly BootSquare[],
  lookOf: (square: BootSquare) => SquareLook | null,
  paint: BootPaint,
  pixelRatio: number,
): void {
  const { width, height } = context.canvas
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, width, height)
  for (const square of squares) {
    const look = lookOf(square)
    if (!look) continue
    const left = width / 2 + square.x * SQUARE_PITCH_PX * pixelRatio
    const top = height / 2 + square.y * SQUARE_PITCH_PX * pixelRatio
    context.setTransform(pixelRatio, 0, 0, pixelRatio, left, top)
    drawBootSquare(context, square, look, paint)
  }
}
