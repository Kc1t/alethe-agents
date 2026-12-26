import { describe, expect, it } from 'vitest'

import { describePhone, formatCountdown, formatLastSeen } from './remoteV2.format'

const NOW = new Date(2026, 11, 26, 10, 0).getTime()

describe('remote v2 formatting', () => {
  it('writes the countdown as m:ss', () => {
    expect(formatCountdown(102)).toBe('1:42')
    expect(formatCountdown(5)).toBe('0:05')
    expect(formatCountdown(-3)).toBe('0:00')
  })

  it('joins the model and the system name', () => {
    expect(describePhone('Pixel 9', 'android')).toBe('Pixel 9 · Android')
    expect(describePhone(null, 'ios')).toBe('iOS')
    expect(describePhone(null, 'tizen')).toBe('tizen')
  })

  it('says yesterday, then a weekday, then a date', () => {
    const yesterday = new Date(2026, 11, 25, 18, 40).getTime()
    expect(formatLastSeen(yesterday, NOW, 'en')).toMatch(/^yesterday, /)
    expect(formatLastSeen(yesterday, NOW, 'pt-BR')).toMatch(/^ontem, 18:40$/)
    const threeDays = new Date(2026, 11, 23, 9, 5).getTime()
    expect(formatLastSeen(threeDays, NOW, 'en')).toMatch(/^Wednesday, /)
    const old = new Date(2026, 10, 2, 9, 5).getTime()
    expect(formatLastSeen(old, NOW, 'en')).toBe('Nov 2')
  })
})
