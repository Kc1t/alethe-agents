import { describe, expect, it } from 'vitest'

import { AGENT_SPRITES, agentPaints, HERO_CLIPS, HERO_PAINT, mixColors } from './sprites'

const DARK = { background: '#101114', text: '#f3f4f6', accent: '', deep: '', dim: '', faint: '' }
const LIGHT = { ...DARK, background: '#ffffff', text: '#212121' }

function expectDrawing(rows: string, paint: Record<string, string>) {
  const list = rows.split('/')
  expect(new Set(list.map((row) => row.length)).size).toBe(1)
  for (const point of new Set(list.join(''))) {
    if (point !== '.' && point !== '-') expect(paint[point]).toMatch(/^#[0-9a-f]{6}$/)
  }
}

describe('the drawings of the welcome', () => {
  it('have rows of the same width and a color for every point', () => {
    for (const { frames } of Object.values(HERO_CLIPS)) {
      expect(frames.length).toBeGreaterThan(0)
      frames.forEach((frame) => expectDrawing(frame, HERO_PAINT))
    }
    for (const { rows, closed, paint } of AGENT_SPRITES) {
      expectDrawing(rows, paint)
      if (closed) expectDrawing(closed, paint)
    }
  })
})

describe('agentPaints', () => {
  it('keeps the colors of the logos on a dark terminal', () => {
    const claude = AGENT_SPRITES.findIndex((agent) => agent.name === 'claude')
    expect(agentPaints(DARK)[claude].awake).toEqual(AGENT_SPRITES[claude].paint)
  })

  it('turns a white logo dark on a light terminal', () => {
    const copilot = AGENT_SPRITES.findIndex((agent) => agent.name === 'copilot')
    expect(agentPaints(DARK)[copilot].color).toBe('#e6edf3')
    expect(agentPaints(LIGHT)[copilot].color).toBe('#1f2328')
  })
})

describe('mixColors', () => {
  it('goes from one color to the other', () => {
    expect(mixColors('#000000', '#ffffff', 0)).toBe('#000000')
    expect(mixColors('#000000', '#ffffff', 0.5)).toBe('#808080')
    expect(mixColors('#000000', '#ffffff', 1)).toBe('#ffffff')
  })
})
