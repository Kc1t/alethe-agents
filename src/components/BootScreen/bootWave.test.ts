import { describe, expect, it } from 'vitest'

import { BOOT_WAVE_CYCLE_MS } from './bootScreen.constants'
import { squareLook } from './bootWave'

describe('squareLook', () => {
  it('shows nothing before the wave arrives and after it has passed', () => {
    expect(squareLook(-1)).toBeNull()
    expect(squareLook(BOOT_WAVE_CYCLE_MS * 0.9)).toBeNull()
  })

  it('arrives in the light color, without the logo', () => {
    expect(squareLook(BOOT_WAVE_CYCLE_MS * 0.08)).toMatchObject({ light: 1, logoOpacity: 0 })
  })

  it('then loses the light and shows the logo in full', () => {
    expect(squareLook(BOOT_WAVE_CYCLE_MS * 0.4)).toEqual({
      opacity: 1,
      scale: 1,
      light: 0,
      logoOpacity: 0.9,
      logoScale: 1,
    })
  })

  it('starts over with the next wave', () => {
    expect(squareLook(BOOT_WAVE_CYCLE_MS * 1.2)).toEqual(squareLook(BOOT_WAVE_CYCLE_MS * 0.2))
  })
})
