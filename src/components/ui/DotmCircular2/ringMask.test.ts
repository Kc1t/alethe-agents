import { describe, expect, it } from 'vitest'

import { dotOpacity, isOutsideRing, RING_FRAMES, ringMask } from './ringMask'

const OPTIONS = {
  size: 13,
  dotSize: 2,
  cellPadding: 1,
  bloom: true,
  opacityBase: 0.08,
  opacityMid: 0.4,
  opacityPeak: 0.95,
}
const DOTS = Array.from({ length: 25 }, (_, index) => index).filter((i) => !isOutsideRing(i))
const litDots = (frame: number) =>
  DOTS.filter((index) => dotOpacity(index, frame, OPTIONS) === OPTIONS.opacityPeak)

describe('ringMask', () => {
  it('lights one side of three dots per frame, counterclockwise', () => {
    expect(litDots(0)).toEqual([1, 2, 3])
    expect(litDots(1)).toEqual([5, 10, 15])
    expect(litDots(2)).toEqual([21, 22, 23])
    expect(litDots(3)).toEqual([9, 14, 19])
  })

  it('ends with a still frame that has no lit side', () => {
    expect(litDots(RING_FRAMES)).toEqual([])
    expect(dotOpacity(1, RING_FRAMES, OPTIONS)).toBe(OPTIONS.opacityMid)
  })

  it('keeps the grid geometry and leaves room for the glow', () => {
    expect(ringMask(OPTIONS)).toMatchObject({ frameSize: 20, inset: 3 })
    expect(ringMask({ ...OPTIONS, bloom: false })).toMatchObject({ frameSize: 14, inset: 0 })
    expect(ringMask({ ...OPTIONS, size: 26, bloom: false }).frameSize).toBe(26)
  })

  it('shares one image between indicators that look the same', () => {
    expect(ringMask({ ...OPTIONS })).toBe(ringMask(OPTIONS))
    expect(ringMask({ ...OPTIONS, bloom: false })).not.toBe(ringMask(OPTIONS))
  })
})
