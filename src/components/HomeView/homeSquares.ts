import type { BuiltinAgentType } from '../../lib/types'
import { SQUARE_COLUMNS, SQUARE_LOGOS, SQUARE_ROWS } from './homeSquares.constants'

export type HomeSquare = { x: number; y: number; logo: BuiltinAgentType }

export function squareKey(x: number, y: number): string {
  return `${x},${y}`
}

export function homeSquares(): HomeSquare[] {
  const count = SQUARE_LOGOS.length
  const first = -Math.floor(SQUARE_COLUMNS / 2)
  return Array.from({ length: SQUARE_COLUMNS }, (_, column) => first + column).flatMap((x) =>
    Array.from({ length: SQUARE_ROWS }, (_, y) => ({
      x,
      y,
      logo: SQUARE_LOGOS[(((2 * x + 5 * y) % count) + count) % count],
    })),
  )
}
