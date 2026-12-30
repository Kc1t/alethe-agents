import { describe, expect, it } from 'vitest'

import { SQUARE_PITCH_PX, SQUARE_SIZE_PX } from '../HomeView/homeSquares.constants'
import { BOOT_MIN_OPACITY } from './bootScreen.constants'
import { bootLogo, bootSquares, squaresAside } from './bootSquares'

describe('squaresAside', () => {
  it.each([500, 800, 860, 1080, 1440, 2560])('reaches both edges of a %i px window', (length) => {
    const covered = squaresAside(length) * 2 * SQUARE_PITCH_PX + SQUARE_SIZE_PX
    expect(covered).toBeGreaterThanOrEqual(length)
    expect(covered - 2 * SQUARE_PITCH_PX).toBeLessThan(length)
  })
})

describe('bootSquares', () => {
  const squares = bootSquares(9, 5)
  const middle = squares.length >> 1

  it('puts a logo in about one square out of six', () => {
    expect(squares).toHaveLength(19 * 11)
    expect(squares.filter((square) => square.logo)).toHaveLength(33)
  })

  it('starts in the middle, at full strength, and gets later and weaker outwards', () => {
    expect(squares[middle]).toMatchObject({ x: 0, y: 0, delayMs: 0, strength: 1 })
    const outwards = squares.slice(middle, middle + 10)
    for (const [index, square] of outwards.slice(1).entries()) {
      expect(square.delayMs).toBeGreaterThan(outwards[index].delayMs)
      expect(square.strength).toBeLessThan(outwards[index].strength)
    }
  })

  it('never lets a square vanish', () => {
    const strengths = bootSquares(20, 12).map((square) => square.strength)
    expect(Math.min(...strengths)).toBe(BOOT_MIN_OPACITY)
  })
})

describe('bootLogo', () => {
  const steps = [-2, -1, 0, 1, 2].flatMap((dx) => [-2, -1, 0, 1, 2].map((dy) => [dx, dy]))

  it('keeps logos apart, and equal ones further, wherever the map repeats', () => {
    for (let x = -30; x <= 30; x++) {
      for (let y = -20; y <= 20; y++) {
        const logo = bootLogo(x, y)
        if (!logo) continue
        for (const [dx, dy] of steps.filter(([dx, dy]) => dx || dy)) {
          const other = bootLogo(x + dx, y + dy)
          if (Math.max(Math.abs(dx), Math.abs(dy)) === 1) expect(other).toBeNull()
          expect(other).not.toBe(logo)
        }
      }
    }
  })
})
