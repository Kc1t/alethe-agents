import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  combo,
  createOpencode,
  DEEPSEEK,
  type FreewayModule,
  HY4,
  load,
  PAID,
  stubLists,
} from './freewayPlugin.testUtils'

const KIMI = 'nvidia/moonshotai/kimi-k3.1-pro'
const NEMOTRON = 'nvidia/nvidia/nemotron-3-ultra-550b-a55b'
const ROUTED = 'openrouter/z-ai/glm-5.3:free'
const COMBOS = {
  combos: [
    { ...combo('quick', [KIMI, ROUTED], true), wait: 15 },
    combo('usual', [NEMOTRON], true),
    combo('routed', [ROUTED], true),
  ],
  active: 'usual',
}
const MINUTE_MS = 60_000

const encoder = new TextEncoder()
const stream = (...pieces: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const piece of pieces) controller.enqueue(encoder.encode(piece))
    },
  })
const answer = (type = 'text/event-stream') =>
  new Response(stream('data: {}\n\n'), { headers: { 'content-type': type } })

async function start(config: Record<string, unknown> = COMBOS, refs = [KIMI, NEMOTRON, ROUTED]) {
  const { default: plugin } = await load(config)
  const opencode = createOpencode(refs, { sessionModel: NEMOTRON })
  return { ...opencode, setup: () => plugin.setup(opencode.ctx) }
}

beforeEach(stubLists)

describe('how long a model may take to start', () => {
  it('is what the combo of each conversation says, or what suits the provider', async () => {
    const opencode = await start()
    const stop = await opencode.setup()
    await opencode.pick('freeway/quick', 's2')
    await vi.waitFor(() => expect(opencode.model('s2')).toBe(KIMI))

    const quick = await opencode.request(answer(), 's2')
    expect(quick.limits).toMatchObject({ headerTimeout: 15_000, chunkTimeout: 2 * MINUTE_MS })
    const usual = await opencode.request(answer())
    expect(usual.limits).toMatchObject({ headerTimeout: MINUTE_MS })
    stop()
  })

  it('is set again only when it changes', async () => {
    const opencode = await start({ ...COMBOS, active: 'quick' })
    const stop = await opencode.setup()
    const { reload } = opencode.ctx.provider
    // The first lists of models it fetches make it read the providers again too
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
    reload.mockClear()
    for (let i = 0; i < 3; i += 1) await opencode.request(answer())
    expect(reload).toHaveBeenCalledOnce()
    stop()
  })

  it('is two minutes for a free model of any other provider, and nothing for a paid one', async () => {
    const paid = 'openrouter/z-ai/glm-5.3'
    const opencode = await start(COMBOS, [ROUTED, paid])
    const stop = await opencode.setup()
    await opencode.pick(ROUTED)
    expect((await opencode.request(answer())).limits).toMatchObject({
      headerTimeout: 2 * MINUTE_MS,
    })
    await opencode.pick(paid)
    expect((await opencode.request(answer())).limits).toBeUndefined()
    await opencode.pick(PAID)
    expect((await opencode.request(answer())).limits).toBeUndefined()
    stop()
  })

  it('goes by what the person set for a provider of their own', async () => {
    const opencode = await start(COMBOS, [ROUTED])
    opencode.settings.set('openrouter', { headerTimeout: 10 * MINUTE_MS })
    const stop = await opencode.setup()
    await opencode.pick('freeway/routed')
    await vi.waitFor(() => expect(opencode.model()).toBe(ROUTED))
    expect((await opencode.request(answer())).limits).toEqual({ headerTimeout: 10 * MINUTE_MS })
    stop()
  })

  it('leaves alone an answer that is not a stream, and the one of a paid model', async () => {
    const opencode = await start()
    const stop = await opencode.setup()
    const json = answer('application/json')
    expect((await opencode.request(json)).response).toBe(json)
    const free = answer()
    expect((await opencode.request(free)).response).not.toBe(free)
    await opencode.pick(PAID)
    const paid = answer()
    expect((await opencode.request(paid)).response).toBe(paid)
    stop()
  })
})

describe('an answer that is only announced', () => {
  let freeway: FreewayModule
  beforeAll(async () => {
    freeway = await load()
  })
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const WAITING = ': PROCESSING\n\n'
  const read = async (body: ReadableStream<Uint8Array>, times: number) => {
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let text = ''
    for (let i = 0; i < times; i += 1) text += decoder.decode((await reader.read()).value)
    return { text, reader }
  }

  it('is given up on when its time is over', async () => {
    const { text, reader } = await read(freeway.untilStart(stream(WAITING, WAITING), 5_000), 2)
    expect(text).toBe(WAITING + WAITING)
    const next = expect(reader.read()).rejects.toThrow('Timed out waiting for the model to start')
    await vi.advanceTimersByTimeAsync(5_000)
    await next
  })

  it('has all the time it needs once it starts, also when the pieces are cut anywhere', async () => {
    let write = (_text: string) => {}
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        write = (text) => controller.enqueue(encoder.encode(text))
      },
    })
    const { reader } = await (async () => {
      write(WAITING + 'da')
      write('ta: {"a":1}\n\n')
      return read(freeway.untilStart(body, 5_000), 2)
    })()
    const late = reader.read()
    await vi.advanceTimersByTimeAsync(60_000)
    write('data: late\n\n')
    expect(new TextDecoder().decode((await late).value)).toBe('data: late\n\n')
  })
})

describe('a model that cannot use tools', () => {
  const COMBO = { combos: [combo('work', [DEEPSEEK, HY4], true)], active: 'work' }

  it('is skipped, and the panel is told which one it is', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'alethe-freeway-'))
    const statePath = join(folder, 'state.json')
    const { default: plugin } = await load({ ...COMBO, statePath })
    const talking = [DEEPSEEK, 'opencode/other-free']
    const opencode = createOpencode([...talking, HY4], { talking })
    const stop = await plugin.setup(opencode.ctx)
    const state = await vi.waitFor(
      () => JSON.parse(readFileSync(statePath, 'utf8')) as { current: string; noTools: unknown },
    )
    stop()
    rmSync(folder, { recursive: true, force: true })
    expect(state.current).toBe(HY4)
    // Only the ones that a combo wanted
    expect(state.noTools).toEqual([{ ref: DEEPSEEK, name: DEEPSEEK }])
  })

  it.each([
    'This model does not support tools',
    "'google/gemma-4' doesn't support function calling",
    'Function calling is not enabled for models/gemma-4',
    '`tool calling` is not supported with this model',
    'No endpoints found that support tool use. Try disabling "bash".',
    '"auto" tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set',
  ])('is left for a day when its provider says "%s"', async (message) => {
    const { default: plugin } = await load(COMBO)
    const opencode = createOpencode([DEEPSEEK, HY4])
    const stop = await plugin.setup(opencode.ctx)
    const decision = { retry: false }
    const error = { status: 400, message, response: { body: JSON.stringify({ message }) } }
    expect(await opencode.fail(DEEPSEEK, 400, { error, decision })).toEqual({
      retry: true,
      delay: 0,
    })
    expect(opencode.model()).toBe(HY4)
    const spent = opencode.store.get('spent') as Record<string, { until: number; reason: string }>
    expect(spent[DEEPSEEK]?.reason).toBe('noTools')
    expect(spent[DEEPSEEK]!.until - Date.now()).toBeGreaterThan(23 * 60 * MINUTE_MS)
    stop()
  })

  it('is not what a bad tool or a bad picture means', async () => {
    const freeway = await load()
    for (const message of [
      "Invalid schema for function 'glob': unsupported type",
      'Image input is not supported by this model',
      'tool_call_id is required',
    ]) {
      const failure = { error: { status: 400, message }, failures: 1, decision: { retry: false } }
      expect(freeway.switchReason(failure)).toBeUndefined()
    }
  })
})
