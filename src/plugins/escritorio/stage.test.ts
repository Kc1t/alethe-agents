import { describe, expect, it } from 'vitest'

import { layoutFor, type LayoutSeat, nextStage, stageFor } from './stage'

function seats(count: number, projects = 1): LayoutSeat[] {
  return Array.from({ length: count }, (_, index) => ({
    key: `s${index}`,
    projectId: `p${index % projects}`,
    projectName: `project ${index % projects}`,
  }))
}

describe('stageFor', () => {
  it('maps the number of desks to a level', () => {
    expect(stageFor(0).level).toBe(1)
    expect(stageFor(1).level).toBe(1)
    expect(stageFor(2).level).toBe(2)
    expect(stageFor(3).level).toBe(2)
    expect(stageFor(4).level).toBe(3)
    expect(stageFor(6).level).toBe(3)
    expect(stageFor(7).level).toBe(4)
    expect(stageFor(40).level).toBe(4)
  })
})

describe('nextStage', () => {
  it('says how many desks the next level needs', () => {
    expect(nextStage(1)).toMatchObject({ stage: { level: 2 }, desks: 2 })
    expect(nextStage(3)).toMatchObject({ stage: { level: 3 }, desks: 4 })
    expect(nextStage(5)).toMatchObject({ stage: { level: 4 }, desks: 7 })
    expect(nextStage(10)).toBeNull()
  })
})

describe('layoutFor', () => {
  it('gives every seat its own slot inside the room', () => {
    for (const count of [1, 2, 3, 4, 6, 7, 12, 25]) {
      const layout = layoutFor(seats(count, 4))
      expect(layout.slots.size).toBe(count)
      const spots = new Set<string>()
      for (const slot of layout.slots.values()) {
        expect(Math.abs(slot.x)).toBeLessThan(layout.width / 2)
        expect(Math.abs(slot.z)).toBeLessThan(layout.depth / 2)
        spots.add(`${slot.x.toFixed(2)}:${slot.z.toFixed(2)}`)
      }
      expect(spots.size).toBe(count)
    }
  })

  it('grows the room with each level', () => {
    const areas = [1, 3, 6, 7].map((count) => {
      const layout = layoutFor(seats(count))
      return layout.width * layout.depth
    })
    for (let i = 1; i < areas.length; i++) expect(areas[i]).toBeGreaterThan(areas[i - 1])
  })

  it('splits the office floor into one room per project, and only there', () => {
    expect(layoutFor(seats(6, 3)).zones).toEqual([])
    const floor = layoutFor(seats(12, 5))
    expect(floor.zones.map((zone) => zone.projectId).sort()).toEqual(['p0', 'p1', 'p2', 'p3', 'p4'])
    for (const zone of floor.zones) {
      for (const [key, slot] of floor.slots) {
        const index = Number(key.slice(1))
        if (`p${index % 5}` !== zone.projectId) continue
        expect(slot.x).toBeGreaterThan(zone.x0)
        expect(slot.x).toBeLessThan(zone.x1)
        expect(slot.z).toBeGreaterThan(zone.z0)
        expect(slot.z).toBeLessThan(zone.z1)
      }
    }
  })
})
