import { describe, expect, it } from 'vitest'

import { chooseMood, hasUnopenedNews, releaseHighlights } from './sceneModel'
const base = {
  typing: false,
  noAgent: false,

  waiting: false,
  finished: false,
  hour: 12,
}
describe('Home scene', () => {
  it('gives typing precedence over every mood', () => {
    expect(chooseMood({ ...base, typing: true, waiting: true, hour: 23 })).toBe('look')
  })
  it('prioritizes a pending approval even before a project exists', () => {
    expect(chooseMood({ ...base, waiting: true })).toBe('point')
  })
  it('uses the night and morning poses', () => {
    expect(chooseMood({ ...base, hour: 23 })).toBe('sleep')
    expect(chooseMood({ ...base, hour: 8 })).toBe('coffee')
  })
  it('falls back to bundled notes without highlights', () => {
    expect(releaseHighlights({ version: '1', date: '', noteKeys: ['home.whatsNew'] })).toEqual([
      { title: 'home.whatsNew' },
    ])
  })
  it('shows news again when the release changes', () => {
    expect(hasUnopenedNews('1', '2', true)).toBe(true)
    expect(hasUnopenedNews('1', '1', true)).toBe(false)
    expect(hasUnopenedNews(null, '2', false)).toBe(false)
    expect(hasUnopenedNews(null, undefined, true)).toBe(false)
  })
})
