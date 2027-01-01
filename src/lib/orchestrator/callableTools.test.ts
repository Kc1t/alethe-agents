import { describe, expect, it } from 'vitest'

import {
  type CallableAgent,
  type CallableModel,
  countOn,
  hasComboPastSwitch,
  rowsOf,
  withSwitch,
} from './callableTools'

const model = (key: string, chain?: CallableModel[]): CallableModel => ({
  key,
  name: key.toUpperCase(),
  ...(chain ? { chain } : {}),
})
const models = (agent: string, count: number) =>
  Array.from({ length: count }, (_, index) => model(`${agent}:m${index + 1}`))

const codex = (count: number): CallableAgent => ({
  agent: 'codex',
  installed: true,
  loading: false,
  models: models('codex', count),
  groups: [],
})

const group = (id: string, count: number) => ({
  key: `opencode:${id}/`,
  id,
  name: id,
  models: Array.from({ length: count }, (_, index) => model(`opencode:${id}/m${index + 1}`)),
})
const groups = [group('nvidia', 3), group('zen', 2)]
const combo = model('opencode:freeway/work', [groups[0].models[0], groups[1].models[1]])
const openCode: CallableAgent = {
  agent: 'opencode',
  installed: true,
  loading: false,
  models: [combo],
  groups,
}

const NONE = new Set<string>()
const keysOf = (...args: Parameters<typeof rowsOf>) => rowsOf(...args).map(({ key }) => key)

describe('withSwitch', () => {
  it('turns a thing off once and back on', () => {
    expect(withSwitch(['codex'], 'claude', false)).toEqual(['codex', 'claude'])
    expect(withSwitch(['codex', 'claude'], 'claude', false)).toEqual(['codex', 'claude'])
    expect(withSwitch(['codex', 'claude'], 'codex', true)).toEqual(['claude'])
  })
})

describe('countOn', () => {
  it('counts a model once, whether it, its provider or its CLI is off', () => {
    expect(countOn(openCode, [])).toEqual({ on: 6, total: 6 })
    expect(
      countOn(openCode, ['opencode:nvidia/', 'opencode:nvidia/m1', 'opencode:zen/m1']),
    ).toEqual({ on: 2, total: 6 })
    expect(countOn(openCode, ['opencode'])).toEqual({ on: 0, total: 6 })
  })
})

describe('hasComboPastSwitch', () => {
  it('tells when a combo that is on goes through a model that is off', () => {
    expect(hasComboPastSwitch(openCode, [])).toBe(false)
    expect(hasComboPastSwitch(openCode, ['opencode:zen/m1'])).toBe(false)
    expect(hasComboPastSwitch(openCode, ['opencode:zen/m2'])).toBe(true)
    expect(hasComboPastSwitch(openCode, ['opencode:nvidia/'])).toBe(true)
  })

  it('says nothing of a combo that no planner can call', () => {
    expect(hasComboPastSwitch(openCode, ['opencode:nvidia/', combo.key])).toBe(false)
    expect(hasComboPastSwitch(openCode, ['opencode:nvidia/', 'opencode'])).toBe(false)
  })
})

describe('rowsOf', () => {
  it('starts with a few models and keeps the rest behind a last line', () => {
    const rows = rowsOf(codex(6), ['codex:m2', 'codex:m6'], NONE)
    expect(rows.map(({ key }) => key)).toEqual(['codex:m1', 'codex:m2', 'codex:m3', 'codex:'])
    expect(rows[1]).toMatchObject({ isOff: true, isLocked: false })
    expect(rows[3]).toMatchObject({ kind: 'more', isOpen: false, hidden: 3, hiddenOff: 1 })
  })

  it('shows every model once open, with a way back', () => {
    const rows = rowsOf(codex(6), [], new Set(['codex']))
    expect(rows).toHaveLength(7)
    expect(rows[6]).toMatchObject({ kind: 'more', isOpen: true })
  })

  it('has no last line for a single model, which takes as much room', () => {
    expect(keysOf(codex(4), [], NONE)).toHaveLength(4)
  })

  it('brings every combo of OpenCode and leaves its providers for the last line', () => {
    expect(keysOf(openCode, [], NONE)).toEqual([combo.key, 'opencode:'])
    const open = new Set(['opencode', 'opencode:zen/'])
    expect(keysOf(openCode, [], open)).toEqual([
      combo.key,
      'opencode:nvidia/',
      'opencode:zen/',
      'opencode:zen/m1',
      'opencode:zen/m2',
      'opencode:',
    ])
  })

  it('goes straight to the providers when there is no combo', () => {
    const rows = keysOf({ ...openCode, models: [] }, [], NONE)
    expect(rows).toEqual(['opencode:nvidia/', 'opencode:zen/'])
  })

  it('locks what hangs from something that is off, and keeps its own switch', () => {
    const open = new Set(['opencode', 'opencode:zen/'])
    const inProvider = rowsOf(openCode, ['opencode:zen/', 'opencode:zen/m1'], open)
    expect(inProvider.map(({ isOff, isLocked }) => [isOff, isLocked])).toEqual([
      [false, false],
      [false, false],
      [true, false],
      [true, true],
      [false, true],
      [false, false],
    ])
    expect(rowsOf(openCode, ['opencode'], open).every(({ isLocked }) => isLocked)).toBe(true)
  })

  it('offers to install a CLI that is not there, instead of its models', () => {
    const rows = rowsOf({ ...codex(6), installed: false }, [], NONE)
    expect(rows.map(({ kind }) => kind)).toEqual(['install'])
  })
})
