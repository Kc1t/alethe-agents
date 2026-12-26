import { describe, expect, it } from 'vitest'

import { homeSquares, squareKey } from './homeSquares'
import { SQUARE_COLUMNS, SQUARE_LOGOS, SQUARE_ROWS } from './homeSquares.constants'

describe('homeSquares', () => {
  const squares = homeSquares()
  const byKey = new Map(squares.map((square) => [squareKey(square.x, square.y), square]))

  it('fills a grid centred on the middle column', () => {
    expect(squares).toHaveLength(SQUARE_COLUMNS * SQUARE_ROWS)
    expect(Math.min(...squares.map((square) => square.x))).toBe(-SQUARE_COLUMNS / 2)
    expect(Math.max(...squares.map((square) => square.x))).toBe(SQUARE_COLUMNS / 2 - 1)
  })

  it('never puts the same logo next to itself, diagonals included', () => {
    for (const square of squares) {
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
        [1, 1],
        [1, -1],
      ]) {
        const neighbour = byKey.get(squareKey(square.x + dx, square.y + dy))
        if (neighbour) expect(neighbour.logo).not.toBe(square.logo)
      }
    }
  })

  it('uses every logo', () => {
    expect(new Set(squares.map((square) => square.logo))).toEqual(new Set(SQUARE_LOGOS))
  })
})
