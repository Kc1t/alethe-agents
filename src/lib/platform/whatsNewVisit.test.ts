import { describe, expect, it } from 'vitest'

import { shouldOpenWhatsNew } from './whatsNewVisit'

const visit = { current: '1.8.0', seen: '1.7.11', setUp: true, wanted: true }

describe('shouldOpenWhatsNew', () => {
  it('opens once for each newer version', () => {
    expect(shouldOpenWhatsNew(visit)).toBe(true)
    expect(shouldOpenWhatsNew({ ...visit, seen: '1.8.0' })).toBe(false)
  })

  it('opens for whoever updates from a version that left no mark', () => {
    expect(shouldOpenWhatsNew({ ...visit, seen: null })).toBe(true)
  })

  it('stays closed on a first install, after going back a version, and when turned off', () => {
    expect(shouldOpenWhatsNew({ ...visit, seen: null, setUp: false })).toBe(false)
    expect(shouldOpenWhatsNew({ ...visit, seen: '1.10.0' })).toBe(false)
    expect(shouldOpenWhatsNew({ ...visit, wanted: false })).toBe(false)
  })
})
