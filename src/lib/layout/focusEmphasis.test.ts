import { describe, expect, it } from 'vitest'

import {
  emphasisShares,
  emphasizeAxis,
  emphasizedPanelLayout,
  emphasizedTracks,
  focusEmphasisApplies,
} from './focusEmphasis'

const rounded = (values: number[] | null) => values?.map((value) => Math.round(value * 1000) / 1000)

describe('focus emphasis', () => {
  it('applies from five panes on screen', () => {
    expect(focusEmphasisApplies(4)).toBe(false)
    expect(focusEmphasisApplies(5)).toBe(true)
  })

  it('weighs the focused track three to one, capped at 75% of the axis', () => {
    expect(rounded(emphasisShares(2, [0]))).toEqual([0.75, 0.25])
    expect(rounded(emphasisShares(3, [1]))).toEqual([0.2, 0.6, 0.2])
    expect(rounded(emphasisShares(4, [0, 1]))).toEqual([0.375, 0.375, 0.125, 0.125])
  })

  it('never pushes another track under the minimum share', () => {
    const shares = emphasisShares(9, [0])!
    expect(Math.min(...shares.slice(1))).toBeGreaterThanOrEqual(0.1)
    expect(emphasisShares(10, [0])).toBeNull()
  })

  it('leaves an axis alone when every track is focused or none is', () => {
    expect(emphasisShares(2, [0, 1])).toBeNull()
    expect(emphasisShares(3, [])).toBeNull()
    expect(emphasisShares(3, [5])).toBeNull()
  })

  it('keeps a focused track that is already larger than the emphasis', () => {
    expect(emphasizeAxis([22, 78], [1])).toBeNull()
    expect(rounded(emphasizeAxis([22, 78], [0]))).toEqual([0.75, 0.25])
  })

  it('builds a panel layout in percent keyed by panel id', () => {
    const layout = emphasizedPanelLayout(['a', 'b', 'c'], { a: 30, b: 40, c: 30 }, ['c'])
    expect(rounded(Object.values(layout!).map((value) => value / 100))).toEqual([0.2, 0.2, 0.6])
    expect(emphasizedPanelLayout(['a', 'b'], {}, ['x'])).toBeNull()
  })

  it('emphasizes every grid track a spanning cell covers', () => {
    expect(rounded(emphasizedTracks(undefined, 3, 0, 2))).toEqual([0.375, 0.375, 0.25])
    expect(rounded(emphasizedTracks([1, 1], 2, 1, 1))).toEqual([0.25, 0.75])
  })
})
