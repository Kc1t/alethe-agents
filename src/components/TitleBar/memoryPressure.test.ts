import { describe, expect, it } from 'vitest'

import { memoryPressure } from './memoryPressure'

describe('memoryPressure', () => {
  it('keeps the existing memory pill thresholds for the compact alert', () => {
    expect(memoryPressure(255)).toBe('critical')
    expect(memoryPressure(256)).toBe('high')
    expect(memoryPressure(511)).toBe('high')
    expect(memoryPressure(512)).toBe('medium')
    expect(memoryPressure(2048)).toBe('normal')
  })

  it('does not report pressure when memory data is unavailable', () => {
    expect(memoryPressure(undefined)).toBe('normal')
  })
})
