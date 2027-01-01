import { describe, expect, it } from 'vitest'

import { layoutCallable, type MapBlock, type MapBox } from './callableLayout'

const line = (key: string, parent: string, more: object = {}) => ({
  key,
  parent,
  height: 36,
  on: true,
  ...more,
})

const blocks: MapBlock[] = [
  { key: 'codex', on: false, lines: [line('a', 'codex', { on: false })] },
  {
    key: 'opencode',
    on: true,
    lines: [
      line('combo', 'opencode'),
      line('zen', 'opencode'),
      line('zen/m1', 'zen'),
      line('more', 'opencode', { loose: true }),
    ],
  },
]

const overlaps = (a: MapBox, b: MapBox) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

describe('layoutCallable', () => {
  it.each([420, 560, 700, 960, 1600])('keeps every box apart and on the map at %i px', (width) => {
    const { planner, boxes, ...size } = layoutCallable(blocks, width)
    const all = [...boxes.values(), ...(planner ? [planner] : [])]
    expect(boxes.size).toBe(7)
    for (const [index, box] of all.entries()) {
      expect(all.slice(index + 1).some((other) => overlaps(box, other))).toBe(false)
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(size.width)
      expect(box.y + box.height).toBeLessThanOrEqual(size.height)
    }
  })

  it('leaves the planner out where it does not fit, and scrolls below that', () => {
    expect(layoutCallable(blocks, 960).planner).not.toBeNull()
    const narrow = layoutCallable(blocks, 560)
    expect(narrow.planner).toBeNull()
    expect(narrow.width).toBe(560)
    expect(layoutCallable(blocks, 300).width).toBeGreaterThan(300)
  })

  it('leads a line to everything a planner can call, and to no button', () => {
    const { edges } = layoutCallable(blocks, 960)
    expect(edges.map(({ key }) => key).sort()).toEqual(
      ['a', 'codex', 'combo', 'opencode', 'zen', 'zen/m1'].sort(),
    )
    expect(edges.filter(({ on }) => !on).map(({ key }) => key)).toEqual(['a', 'codex'])
  })

  it('lights the point lines leave from while one of them is on', () => {
    const { planner, ports } = layoutCallable(blocks, 960)
    const at = (x: number) => ports.filter((port) => port.at[0] === x)
    expect(planner && at(planner.x + planner.width)).toEqual([
      expect.objectContaining({ on: true }),
    ])
  })

  it('steps the models of a provider in', () => {
    const { boxes } = layoutCallable(blocks, 960)
    const [provider, model] = [boxes.get('zen'), boxes.get('zen/m1')]
    expect(model && provider && model.x > provider.x).toBe(true)
  })
})
