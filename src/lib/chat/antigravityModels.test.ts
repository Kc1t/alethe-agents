import { describe, expect, it } from 'vitest'

import { groupAntigravityModels, sessionAntigravityModels } from './antigravityModels'

const listed = ['gemini-helium-high', 'gemini-helium-low', 'gemini-4-hydrogen-xhigh', 'plain'].map(
  (id) => ({ id, label: id }),
)

describe('Antigravity models', () => {
  it('lists each model once, with its thinking levels in order', () => {
    expect(groupAntigravityModels(listed)).toEqual([
      { id: 'gemini-helium', name: 'Gemini Helium', efforts: ['low', 'high'] },
      { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', efforts: ['xhigh'] },
      { id: 'plain', name: 'Plain', efforts: [] },
    ])
  })

  it('takes the names of an open session and keeps the levels already known', () => {
    const { models, current } = sessionAntigravityModels(
      [
        {
          id: 'model',
          currentValue: 'gemini-4-hydrogen',
          options: [
            { value: 'gemini-helium', name: 'Gemini Helium' },
            { value: 'gemini-4-hydrogen', name: 'Gemini Hydrogen' },
          ],
        },
        { id: 'thought_level', options: [{ value: 'medium' }, { value: 'high' }] },
      ],
      groupAntigravityModels(listed.slice(0, 2)),
    )
    expect(current).toBe('Gemini Hydrogen')
    expect(models).toEqual([
      { id: 'gemini-helium', name: 'Gemini Helium', efforts: ['low', 'high'] },
      { id: 'gemini-4-hydrogen', name: 'Gemini Hydrogen', efforts: ['medium', 'high'] },
    ])
  })

  it('reads nothing from a session without options', () => {
    expect(sessionAntigravityModels(undefined, null)).toEqual({ models: [], current: undefined })
  })
})
