import { describe, expect, it } from 'vitest'

import type { ClaudeCatalog, FreewayStatus } from '../../lib/tauri'
import { type ChatModelLists, effortLevels, modelName, modelSections } from './chatOptions'
import { openCodeSections } from './openCodeModels'

const catalog: ClaudeCatalog = {
  commands: [],
  agents: [],
  mcpServers: [],
  models: [
    {
      value: 'opus',
      resolvedModel: 'claude-opus-5-5[1m]',
      displayName: 'Opus',
      supportedEffortLevels: ['low', 'high'],
    },
    { value: 'haiku', resolvedModel: 'claude-haiku-4-5', displayName: 'Haiku' },
  ],
}

describe('effortLevels', () => {
  it('matches the resolved model with or without its context suffix', () => {
    expect(effortLevels('claude', 'claude-opus-5-5', catalog, null)).toEqual(['low', 'high'])
    expect(effortLevels('claude', 'claude-opus-5-5[1m]', catalog, null)).toEqual(['low', 'high'])
    expect(effortLevels('claude', 'opus', catalog, null)).toEqual(['low', 'high'])
  })

  it('keeps offering effort while the catalog is missing or does not know the model', () => {
    expect(effortLevels('claude', 'claude-opus-5-5', null, null).length).toBeGreaterThan(0)
    expect(effortLevels('claude', 'claude-new-model', catalog, null).length).toBeGreaterThan(0)
    expect(effortLevels('codex', 'gpt-5', null, null).length).toBeGreaterThan(0)
  })

  it('hides effort for a model the CLI says has none', () => {
    expect(effortLevels('claude', 'haiku', catalog, null)).toEqual([])
  })
})

describe('the models of OpenCode', () => {
  const t: Parameters<typeof modelSections>[0] = (key) => key
  const model = (id: string) => ({ id, name: id })
  const lists: ChatModelLists = {
    claudeModels: null,
    codexModels: null,
    openCodeModels: ['openai/gpt-6', 'opencode/hy4-flash-free', 'kilo/solar'].map(model),
    openCodeFreeway: null,
  }
  const HY4 = 'opencode/hy4-flash-free'
  const freeway: FreewayStatus = {
    model: null,
    combos: [
      { id: 'recommended', name: 'Recommended', order: ['kilo/solar', HY4] },
      { id: 'work', name: 'Work', order: [HY4] },
      { id: 'empty', name: 'Empty', order: ['nvidia/z-ai/glm-5.3'] },
    ],
    active: 'recommended',
    state: {
      effective: 'kilo/solar',
      models: [
        { ref: HY4, name: 'Hy4' },
        { ref: 'kilo/solar', name: 'Solar' },
      ],
      combos: { recommended: 'kilo/solar', work: HY4, empty: null },
    },
  }
  const groups = (changes: Partial<ChatModelLists> = {}, current = '') =>
    modelSections(t, 'opencode', { ...lists, ...changes }, current).map(
      ({ heading, detail, options }) => [
        [heading, detail].filter(Boolean).join(' '),
        options.map(({ value }) => value),
      ],
    )
  const COMBOS = 'chatMode.model.freeway chatMode.model.combos'
  const BUILT_IN = 'opencode chatMode.model.builtIn'

  it('keeps its own models and the ones with a free id apart while Freeway is off', () => {
    const listed = [...(lists.openCodeModels ?? []), model('nvidia/z-ai/glm-5.3')]
    expect(groups({ openCodeModels: listed })).toEqual([
      ['chatMode.model.heading', ['']],
      ['openai chatMode.model.official', ['openai/gpt-6']],
      ['kilo chatMode.model.official', ['kilo/solar']],
      [BUILT_IN, [HY4]],
      ['nvidia chatMode.model.free', ['nvidia/z-ai/glm-5.3']],
    ])
  })

  it('has a group for the combos and one for each provider, free ones before paid ones', () => {
    // OpenCode lists the combos too, and the single ones follow the order of the active combo
    const ids = ['opencode/big-pickle', 'openai/gpt-6', HY4, 'kilo/pro', 'open-router/a:free']
    ids.push('kilo/a:free', 'kilo/solar', 'freeway/work')
    expect(groups({ openCodeFreeway: freeway, openCodeModels: ids.map(model) })).toEqual([
      [COMBOS, ['', 'freeway/work']],
      [BUILT_IN, [HY4, 'opencode/big-pickle']],
      ['kilo chatMode.model.freeway', ['kilo/solar', 'kilo/a:free']],
      ['open router chatMode.model.freeway', ['open-router/a:free']],
      ['openai chatMode.model.official', ['openai/gpt-6']],
      ['kilo chatMode.model.official', ['kilo/pro']],
    ])
  })

  it('starts on what the panel is on: the active combo or one model', () => {
    const lines = (changes: Partial<FreewayStatus>, current = '') =>
      openCodeSections(t, lists.openCodeModels, { ...freeway, ...changes }, current)
    expect(lines({})[0].options[0]).toEqual({
      value: '',
      label: 'Recommended',
      description: 'chatMode.model.freewayNow',
    })

    const [combos, builtIn, free] = lines({ model: 'kilo/solar' })
    expect(combos.options.map(({ value }) => value)).toEqual([
      'freeway/recommended',
      'freeway/work',
    ])
    expect(free.options[0]).toEqual({
      value: '',
      label: 'Solar',
      description: 'chatMode.model.freewayChosen',
    })
    // The model picked in the panel is not there twice, also when the chat asked for it by name
    expect(free.options).toHaveLength(1)
    expect(builtIn.options.map(({ value }) => value)).toEqual([HY4])
    expect(lines({ model: 'kilo/solar' }, 'kilo/solar')[2].options[0].value).toBe('kilo/solar')
    // One of OpenCode stays with the others of OpenCode
    expect(lines({ model: HY4 })[1].options.map(({ value }) => value)).toEqual([''])
    // OpenCode takes a moment to list the models of a key that was just saved
    expect(lines({ model: 'nvidia/new' })[2]).toMatchObject({
      heading: 'nvidia',
      options: [{ value: '', label: 'New' }],
    })
  })

  it('says on the button which combo the chat goes through, or the one model it is on', () => {
    const says = (current: string, changes: Partial<FreewayStatus> = {}, resolved = 'Solar') =>
      modelName(
        t,
        'opencode',
        { ...lists, openCodeFreeway: { ...freeway, ...changes } },
        current,
        resolved,
      )
    expect(says('')).toBe('Recommended')
    expect(says('freeway/work')).toBe('Work')
    expect(says('freeway/deleted')).toBe('Recommended')
    expect(says('', { model: 'kilo/solar' })).toBe('Solar')
    expect(says(HY4, {}, 'Hy4')).toBe('Hy4')
    expect(modelName(t, 'opencode', lists, '', 'Solar')).toBe('Solar')
    expect(modelName(t, 'opencode', lists, 'openai/gpt-6')).toBe('openai/gpt-6')
  })

  it('opens with every combo and only a few models, the one in use among them', () => {
    const ids = ['openai/gpt-6', 'kilo/1:free', 'kilo/2:free', 'kilo/3:free', 'kilo/solar', HY4]
    ids.push('opencode/big-pickle')
    const few = (current = '', changes: Partial<FreewayStatus> = {}) =>
      openCodeSections(t, ids.map(model), { ...freeway, ...changes }, current).map(
        ({ few, options }) => [options.length, few?.map(({ value }) => value)],
      )
    // First the ones of OpenCode, then what the active combo would use
    expect(few()).toEqual([
      [2, undefined],
      [2, [HY4, 'opencode/big-pickle']],
      [4, ['kilo/solar']],
      [1, []],
    ])
    expect(few('openai/gpt-6').slice(1)).toEqual([
      [2, [HY4, 'opencode/big-pickle']],
      [4, []],
      [1, ['openai/gpt-6']],
    ])
    // A model with no quota left waits behind the others
    const until = Date.now() + 60_000
    const spent = { 'kilo/solar': { until }, [HY4]: { until } }
    expect(few('', { state: { ...freeway.state!, spent } }).slice(1, 3)).toEqual([
      [2, ['opencode/big-pickle', HY4]],
      [4, ['kilo/1:free']],
    ])
  })

  it('says that a combo is paused, and does not name a model that cannot answer now', () => {
    const about = (until: number) => {
      const state = { ...freeway.state!, spent: { [HY4]: { until } } }
      const [combos] = openCodeSections(t, [], { ...freeway, state }, '')
      return combos.options.map(({ description }) => description)
    }
    const NOW = 'chatMode.model.freewayNow'
    expect(about(Date.now() + 60_000)).toEqual([NOW, 'chatMode.model.freewayPaused'])
    expect(about(Date.now() - 1)).toEqual([NOW, NOW])
  })

  it('counts a chat on the active combo, or on a deleted one, as on the first line', () => {
    for (const current of ['freeway/recommended', 'freeway/deleted']) {
      expect(groups({ openCodeFreeway: freeway }, current)[0]).toEqual([
        COMBOS,
        [current, 'freeway/work'],
      ])
      expect(groups({}, current)[0]).toEqual(['chatMode.model.heading', [current]])
    }
  })

  it('leaves out a group with nothing in it, and never the model in use', () => {
    expect(groups({ openCodeModels: null })).toEqual([['chatMode.model.heading', ['']]])
    expect(groups({ openCodeModels: null }, 'openai/gpt-6')[1]).toEqual([
      'openai chatMode.model.official',
      ['openai/gpt-6'],
    ])
  })
})
