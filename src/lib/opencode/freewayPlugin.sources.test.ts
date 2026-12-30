import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  combo,
  createOpencode,
  DEEPSEEK,
  type FreewayModule,
  HY4,
  load,
  model,
  stubLists,
  toRef,
} from './freewayPlugin.testUtils'

/** The sources that OpenCode does not know. */
const ADDED = ['dahl', 'dl', 'freeinference']
const DAHL = 'dahl/deepseek-ai/DeepSeek-V4-Flash-0731'

let folder: string
let statePath: string
let freeway: FreewayModule

beforeEach(stubLists)
beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'alethe-freeway-'))
  statePath = join(folder, 'state.json')
  freeway = await load({ statePath })
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

/** What the panel reads: the sources with a model to use, and the models that are paused. */
function shared() {
  const state = JSON.parse(readFileSync(statePath, 'utf8')) as {
    models: { ref: string }[]
    spent: Record<string, unknown>
  }
  const sources = new Set(state.models.map(({ ref }) => ref.split('/')[0]))
  return { sources: [...sources], paused: Object.keys(state.spent) }
}

describe('the free sources that OpenCode does not know', () => {
  it('have a place for a key, and nothing to pick until it is there', async () => {
    const opencode = createOpencode([DEEPSEEK])
    const stop = await freeway.default.setup(opencode.ctx)
    for (const id of ADDED) {
      const methods = [{ type: 'key', label: 'API key' }]
      expect(opencode.integrations.get(id)).toMatchObject({ methods })
      expect(opencode.refs().some((ref) => ref.startsWith(`${id}/`))).toBe(false)
    }
    stop()
  })

  it('take over like any other free model once they have one', async () => {
    const opencode = createOpencode([DEEPSEEK], { owns: ['kilo', 'dahl'] })
    const stop = await freeway.default.setup(opencode.ctx)
    await opencode.fail(DEEPSEEK, 429)
    const model = toRef(DAHL)
    expect(opencode.switchModel).toHaveBeenCalledWith({ sessionID: 's1', model })
    stop()
  })

  it('hand over to the next model after a request, like any other', async () => {
    const opencode = createOpencode([DEEPSEEK], { owns: ['dahl'], sessionModel: DAHL })
    const stop = await freeway.default.setup(opencode.ctx)
    // Freeway sets the wait limit of the source right before the request leaves.
    const { limits } = await opencode.request(new Response())
    expect(limits).toMatchObject({ headerTimeout: 120_000 })
    expect(await opencode.fail(DAHL, 402)).toEqual({ retry: true, delay: 0 })
    expect(opencode.model()).toBe(DEEPSEEK)
    stop()
  })

  it('are left as they are when OpenCode or the person already has them', async () => {
    const opencode = createOpencode([DEEPSEEK, 'dahl/mine'])
    const stop = await freeway.default.setup(opencode.ctx)
    expect(opencode.integrations.get('dahl')).toEqual({ name: 'dahl', methods: [] })
    expect(opencode.refs().filter((ref) => ref.startsWith('dahl/'))).toEqual(['dahl/mine'])
    stop()
  })
})

describe('a new key', () => {
  it('shows the panel its models without starting again', async () => {
    const opencode = createOpencode([DEEPSEEK])
    const stop = await freeway.default.setup(opencode.ctx)
    await vi.waitFor(() => expect(shared().sources).toEqual(['opencode', 'kilo']))
    opencode.connect('dahl')
    await vi.waitFor(() => expect(shared().sources).toContain('dahl'))
    stop()
  })

  it('gives its source another try at once, and no other one', async () => {
    const opencode = createOpencode([DEEPSEEK], { owns: ['dahl'], sessionModel: DAHL })
    const stop = await freeway.default.setup(opencode.ctx)
    await opencode.fail(DAHL, 401)
    await opencode.fail(DEEPSEEK, 429)
    await vi.waitFor(() => expect(shared().paused).toEqual([DAHL, DEEPSEEK]))
    opencode.connect('dahl')
    await vi.waitFor(() => expect(shared().paused).toEqual([DEEPSEEK]))
    stop()
  })
})

describe('a source that opencode.json turns on', () => {
  const refs = [DEEPSEEK, DAHL, HY4]
  const start = async (settings = {}) => {
    const opencode = createOpencode(refs, { keyless: ['dahl'] })
    opencode.settings.set('dahl', settings)
    const plugin = await load({ statePath, combos: [combo('work', refs)] })
    return { opencode, stop: await plugin.default.setup(opencode.ctx) }
  }

  it('is skipped without a key, and the panel asks for it', async () => {
    const { opencode, stop } = await start()
    await opencode.fail(DEEPSEEK, 429)
    expect(opencode.model()).toBe(HY4)
    expect(shared().sources).toEqual(['opencode', 'kilo'])
    stop()
  })

  it('takes its place once it has one', async () => {
    const { opencode, stop } = await start()
    opencode.connect('dahl')
    await vi.waitFor(() => expect(shared().sources).toContain('dahl'))
    await opencode.fail(DEEPSEEK, 429)
    expect(opencode.model()).toBe(DAHL)
    stop()
  })

  it.each([
    ['as a setting', { apiKey: 'mine' }],
    ['as a header', { headers: { Authorization: 'Bearer mine' } }],
  ])('has its key when it is written there %s', async (_, settings) => {
    const { opencode, stop } = await start(settings)
    await opencode.fail(DEEPSEEK, 429)
    expect(opencode.model()).toBe(DAHL)
    stop()
  })
})

it('tells the panel what another OpenCode, running next to this one, found', async () => {
  const opencode = createOpencode([DEEPSEEK])
  const stop = await freeway.default.setup(opencode.ctx)
  await vi.waitFor(() => expect(shared().paused).toEqual([]))
  opencode.store.set('spent', { [DEEPSEEK]: { until: Date.now() + 60_000, reason: 'quota' } })
  await opencode.ctx.model.reload()
  await vi.waitFor(() => expect(shared().paused).toEqual([DEEPSEEK]))
  stop()
})

it('offers no model of AMD that is too small for an agent', () => {
  expect(freeway.isFree(model('amd-tokenlab/Qwen4-35B-A3B'))).toBe(true)
  expect(freeway.isFree(model('amd-tokenlab/MiniCPM-V-4.7-1B'))).toBe(false)
  expect(freeway.isFree(model('amd-tokenlab/MiniCPM5-2B'))).toBe(false)
})

describe('Requesty', () => {
  const GEMMA = 'requesty/gemma-4-31b-it'

  it('serves its free models from the provider that does not charge for them', async () => {
    const opencode = createOpencode([DEEPSEEK, GEMMA, 'requesty/claude'])
    const stop = await freeway.default.setup(opencode.ctx)
    expect(opencode.sentAs(GEMMA)).toBe('google/gemma-4-31b-it')
    expect(opencode.sentAs('requesty/claude')).toBeUndefined()
    stop()
  })

  it('is not trusted when it lists another model at price 0', () => {
    expect(freeway.isFree(model(GEMMA))).toBe(true)
    expect(freeway.isFree(model('requesty/brand-new'))).toBe(false)
  })
})
