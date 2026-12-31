import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  combo,
  createOpencode,
  DEEPSEEK,
  type FreewayModule,
  HY4,
  KILO_AUTO,
  load,
  type Message,
  model,
  PAID,
  PICKLE,
  refOf,
  stubLists,
  toRef,
} from './freewayPlugin.testUtils'

const HOUR_MS = 60 * 60 * 1000
const KIMI = 'nvidia/moonshotai/kimi-k3.1-pro'

beforeEach(stubLists)

describe('Freeway inside OpenCode', () => {
  it('starts on the best free model and turns Kilo on without an account', async () => {
    const { default: plugin } = await load()
    const opencode = createOpencode([PICKLE, HY4, DEEPSEEK])
    const stop = await plugin.setup(opencode.ctx)
    expect(opencode.selected()).toBe(DEEPSEEK)
    expect(opencode.refs()).toContain(KILO_AUTO)
    expect(opencode.refs()).not.toContain('kilo/paid')
    expect(opencode.refs()).not.toContain('kilo/chat-only:free')
    stop()
  })

  it('hides free models that are gone from the live list', async () => {
    const { default: plugin } = await load()
    const opencode = createOpencode([DEEPSEEK, 'opencode/dead-free'])
    const stop = await plugin.setup(opencode.ctx)
    expect(opencode.refs()).not.toContain('opencode/dead-free')
    stop()
  })

  it('leaves a connected Kilo account alone', async () => {
    const { default: plugin } = await load()
    const opencode = createOpencode([DEEPSEEK], { owns: ['kilo'] })
    const stop = await plugin.setup(opencode.ctx)
    expect(opencode.refs()).not.toContain(KILO_AUTO)
    stop()
  })

  it('moves the running task to the next model when the quota ends', async () => {
    const { default: plugin } = await load()
    const opencode = createOpencode([DEEPSEEK, HY4])
    const stop = await plugin.setup(opencode.ctx)

    const decision = await opencode.fail(DEEPSEEK, 429)

    expect(decision).toEqual({ retry: true, delay: 0 })
    expect(opencode.switchModel).toHaveBeenCalledWith({
      sessionID: 's1',
      model: { providerID: 'opencode', id: 'hy4-flash-free' },
    })
    expect(opencode.selected()).toBe(HY4)
    stop()
  })

  it('gives a silent model two minutes, but leaves a connected Zen account alone', async () => {
    const { default: plugin } = await load()
    const limits = { headerTimeout: 120_000, chunkTimeout: 120_000 }
    const free = createOpencode([DEEPSEEK])
    const stopFree = await plugin.setup(free.ctx)
    expect(free.settings.get('opencode')).toEqual(limits)
    expect(free.settings.get('kilo')).toEqual({ ...limits, apiKey: 'anonymous' })
    stopFree()

    const connected = createOpencode([DEEPSEEK], { owns: ['opencode'] })
    const stopConnected = await plugin.setup(connected.ctx)
    expect(connected.settings.has('opencode')).toBe(false)
    stopConnected()
  })

  it('gives a model of NVIDIA one minute to start, unless the person set another limit', async () => {
    const { default: plugin } = await load()
    const opencode = createOpencode([KIMI])
    const stop = await plugin.setup(opencode.ctx)
    expect(opencode.settings.get('nvidia')).toEqual({
      headerTimeout: 60_000,
      chunkTimeout: 120_000,
    })
    stop()

    const patient = createOpencode([KIMI])
    patient.settings.set('nvidia', { headerTimeout: 300_000 })
    const stopPatient = await plugin.setup(patient.ctx)
    expect(patient.settings.get('nvidia')).toMatchObject({ headerTimeout: 300_000 })
    stopPatient()
  })

  it('goes on with another model after an answer that does nothing', async () => {
    const { default: plugin } = await load()
    const empty = { type: 'assistant', model: toRef(DEEPSEEK), content: [], finish: 'stop' }
    const opencode = createOpencode([DEEPSEEK, HY4], { messages: [empty] })
    const stop = await plugin.setup(opencode.ctx)

    await opencode.finish()

    expect(opencode.switchModel).toHaveBeenCalledWith({ sessionID: 's1', model: toRef(HY4) })
    expect(opencode.synthetic).toHaveBeenCalledOnce()
    stop()
  })

  it('ends there when no other model is left, or the model is a paid one', async () => {
    const { default: plugin } = await load({ combos: [combo('work', [DEEPSEEK], true)] })
    for (const ref of [DEEPSEEK, PAID]) {
      const empty = { type: 'assistant', model: toRef(ref), content: [], finish: 'stop' }
      const opencode = createOpencode([DEEPSEEK], { sessionModel: ref, messages: [empty] })
      const stop = await plugin.setup(opencode.ctx)
      await opencode.finish()
      expect(opencode.switchModel).not.toHaveBeenCalled()
      expect(opencode.synthetic).not.toHaveBeenCalled()
      stop()
    }
  })

  it('moves a conversation with an image to a model that sees it', async () => {
    const { default: plugin } = await load()
    const messages = [{ type: 'user', files: [{ mime: 'image/png' }] }]
    const opencode = createOpencode([DEEPSEEK, HY4, PICKLE], { messages, seeing: [PICKLE] })
    const stop = await plugin.setup(opencode.ctx)
    await opencode.fail(DEEPSEEK, 429)
    expect(opencode.switchModel).toHaveBeenCalledWith({ sessionID: 's1', model: toRef(PICKLE) })
    stop()
  })

  it('blames no model while the computer is offline', async () => {
    const { default: plugin } = await load()
    const opencode = createOpencode([DEEPSEEK, HY4])
    const stop = await plugin.setup(opencode.ctx)
    const error = { type: 'provider.transport', message: 'Timed out waiting for response headers' }
    const decision = { retry: true, delay: 2_000 }

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    expect(await opencode.fail(DEEPSEEK, 0, { error, decision })).toEqual(decision)
    expect(opencode.switchModel).not.toHaveBeenCalled()
    expect(opencode.store.get('spent')).toBeUndefined()
    stop()
  })

  it('ends on the FreeLLMAPI of the person when the others are used up', async () => {
    const { default: plugin } = await load()
    const opencode = createOpencode([DEEPSEEK, 'freellmapi/auto'], { sessionModel: KILO_AUTO })
    const stop = await plugin.setup(opencode.ctx)
    await opencode.fail(DEEPSEEK, 429)
    await opencode.fail(KILO_AUTO, 429)
    const model = toRef('freellmapi/auto')
    expect(opencode.switchModel).toHaveBeenCalledWith({ sessionID: 's1', model })
    stop()
  })

  it('tells the panel nothing about a model the person disabled', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'alethe-freeway-'))
    const statePath = join(folder, 'state.json')
    const { default: plugin } = await load({ statePath })
    const opencode = createOpencode([DEEPSEEK, HY4], { disabled: [DEEPSEEK] })
    const stop = await plugin.setup(opencode.ctx)
    const state = await vi.waitFor(
      () =>
        JSON.parse(readFileSync(statePath, 'utf8')) as {
          current: string
          models: { ref: string }[]
          silence: Record<string, number>
        },
    )
    stop()
    rmSync(folder, { recursive: true, force: true })
    expect(state.current).toBe(HY4)
    expect(state.models.map((entry) => entry.ref)).toEqual([HY4, KILO_AUTO])
    // The chat counts down to the moment the next model gets its turn
    expect(state.silence).toMatchObject({ opencode: 120_000, kilo: 120_000, openrouter: 120_000 })
  })

  it('never touches a paid model of the person', async () => {
    const { default: plugin } = await load()
    const opencode = createOpencode([DEEPSEEK], { sessionModel: PAID })
    const stop = await plugin.setup(opencode.ctx)
    const decision = await opencode.fail(PAID, 429)
    expect(decision).toEqual({ retry: true, delay: 15 * 60 * 1000 })
    expect(opencode.switchModel).not.toHaveBeenCalled()
    stop()
  })

  it('does not move the session when another model, such as the one for titles, fails', async () => {
    const { default: plugin } = await load()
    const opencode = createOpencode([DEEPSEEK, HY4], { sessionModel: DEEPSEEK })
    const stop = await plugin.setup(opencode.ctx)
    expect(await opencode.fail(HY4, 429)).toEqual({ retry: false })
    expect(opencode.switchModel).not.toHaveBeenCalled()
    stop()
  })

  describe('when OpenCode names a conversation with a small paid model', () => {
    const FREE = 'openrouter/z-ai/glm-5.3:free'
    const SMALL = 'openrouter/openai/gpt-6-luna-pro'
    const nameWith = async (options: Parameters<typeof createOpencode>[1]) => {
      const { default: plugin } = await load()
      const opencode = createOpencode([DEEPSEEK, FREE, SMALL], options)
      const stop = await plugin.setup(opencode.ctx)
      const used = await opencode.nameWith(SMALL)
      stop()
      return used
    }

    it('uses the free model of the conversation instead', async () => {
      expect(await nameWith({ sessionModel: FREE })).toBe(FREE)
    })

    it('leaves the choice of the person alone', async () => {
      expect(await nameWith({ sessionModel: FREE, titleModel: SMALL })).toBe(SMALL)
      expect(await nameWith({ sessionModel: 'openrouter/z-ai/glm-5.3' })).toBe(SMALL)
    })
  })

  describe('in private mode', () => {
    const PRIVATE = { combos: [combo('work', [DEEPSEEK, HY4], true)] }

    it('neither offers Kilo nor falls back to a model outside the list', async () => {
      const { default: plugin } = await load(PRIVATE)
      const opencode = createOpencode([PICKLE, DEEPSEEK, HY4])
      const stop = await plugin.setup(opencode.ctx)
      expect(opencode.refs()).not.toContain(KILO_AUTO)

      expect(await opencode.fail(DEEPSEEK, 429)).toEqual({ retry: true, delay: 0 })
      stop()
    })

    it('keeps away from models that train on the code when it gets no list', async () => {
      const { default: plugin, rankFree } = await load({ combos: [combo('work', [], true)] })
      const opencode = createOpencode([PICKLE, KILO_AUTO, HY4], { owns: ['kilo'] })
      const stop = await plugin.setup(opencode.ctx)
      expect(opencode.selected()).toBe(HY4)
      expect(await opencode.fail(HY4, 429)).toEqual({ retry: false })
      stop()

      const models = [PICKLE, KILO_AUTO, HY4].map((ref) => model(ref))
      const refs = (strict: boolean) =>
        rankFree(models, { chosen: null, order: [], strict, now: 0 }).map(refOf)
      expect(refs(true)).toEqual([HY4])
      expect(refs(false)).toEqual([HY4, KILO_AUTO, PICKLE])
    })

    it('fails instead of leaving the list, and keeps the default inside it', async () => {
      const { default: plugin } = await load(PRIVATE)
      const opencode = createOpencode([PICKLE, DEEPSEEK, HY4])
      opencode.store.set('spent', { [HY4]: { until: Date.now() + HOUR_MS, reason: 'quota' } })
      const stop = await plugin.setup(opencode.ctx)

      expect(await opencode.fail(DEEPSEEK, 429)).toEqual({ retry: false })
      expect(opencode.switchModel).not.toHaveBeenCalled()
      expect(opencode.selected()).toBe(DEEPSEEK)
      stop()
    })
  })
})

describe('Freeway rules', () => {
  let freeway: FreewayModule
  beforeAll(async () => {
    freeway = await load()
  })

  it.each([
    [
      'a long wait for quota',
      { error: { status: 429 }, failures: 1, decision: { retry: true, delay: 900_000 } },
      'quota',
    ],
    [
      'a short rate limit',
      { error: { status: 429 }, failures: 1, decision: { retry: true, delay: 5_000 } },
      undefined,
    ],
    [
      'a model that is gone',
      { error: { status: 404 }, failures: 1, decision: { retry: false } },
      'gone',
    ],
    [
      'a key without credit',
      { error: { status: 402 }, failures: 1, decision: { retry: false } },
      'quota',
    ],
    [
      'a model that was retired',
      { error: { status: 410 }, failures: 1, decision: { retry: true, delay: 2_000 } },
      'gone',
    ],
    [
      'a first server error',
      { error: { status: 500 }, failures: 1, decision: { retry: true, delay: 2_000 } },
      undefined,
    ],
    [
      'a server that keeps failing',
      { error: { status: 500 }, failures: 3, decision: { retry: true, delay: 2_000 } },
      'failing',
    ],
  ])('treats %s', (_case, failure, expected) => {
    expect(freeway.switchReason(failure)).toBe(expected)
  })

  it('goes on past the list of a combo with the models that did well, unless it is strict', () => {
    const [CRUX, GLM] = ['opencode/crux-alpha-free', 'openrouter/z-ai/glm-5.3:free']
    const models = [CRUX, HY4, DEEPSEEK, GLM].map((ref) => model(ref))
    const options = { chosen: null, order: [GLM], now: 0 }
    const rank = (strict: boolean) => freeway.rankFree(models, { ...options, strict }).map(refOf)
    expect(rank(false)).toEqual([GLM, DEEPSEEK, HY4, CRUX])
    expect(rank(true)).toEqual([GLM])
  })

  it('moves on when only the free tier refuses the size of a request', () => {
    const decision = { retry: false }
    const body = '{"error":{"code":"free_rate_limited"}}'
    const failure = { error: { status: 400, response: { body } }, failures: 1, decision }
    expect(freeway.switchReason(failure)).toBe('failing')
    // Any other bad request would fail the same way on every model.
    expect(freeway.switchReason({ error: { status: 400 }, failures: 1, decision })).toBeUndefined()
  })

  it('leaves a model that is stuck at once, and one that OpenCode gives up on', () => {
    const retry = { retry: true, delay: 2_000 }
    const stuck = { type: 'provider.transport', message: 'Timed out waiting for response headers' }
    const offline = { type: 'provider.transport', message: 'Unable to connect' }
    expect(freeway.switchReason({ error: stuck, failures: 1, decision: retry })).toBe('failing')
    expect(freeway.switchReason({ error: offline, failures: 1, decision: retry })).toBeUndefined()
    const decision = { retry: false }
    expect(freeway.switchReason({ error: offline, failures: 1, decision })).toBe('failing')
    expect(freeway.switchReason({ error: { status: 503 }, failures: 1, decision })).toBe('failing')
  })

  it.each<[string, Partial<Message>, string | undefined]>([
    ['nothing at all', { content: [] }, 'failing'],
    ['only thoughts', { content: [{ type: 'reasoning', text: 'hm' }] }, 'failing'],
    [
      'a call as text',
      { content: [{ type: 'text', text: 'Ok.\n<tool_call>{"name":"x"}' }] },
      'noTools',
    ],
    ['a real answer', { content: [{ type: 'text', text: 'It is 7.' }] }, undefined],
    ['a tool', { content: [{ type: 'tool' }] }, undefined],
    ['a refusal', { content: [], finish: 'content-filter' }, undefined],
    ['an error', { content: [], error: {} }, undefined],
    [
      'an example in a code block',
      { content: [{ type: 'text', text: 'Like this:\n```\n<tool_call>{}\n```' }] },
      undefined,
    ],
  ])('judges an answer with %s', (_case, message, expected) => {
    expect(freeway.deadAnswer({ type: 'assistant', finish: 'stop', ...message })).toBe(expected)
  })

  it('leaves a model that keeps asking for a short wait', () => {
    // A shared free pool that is full answers "retry in 10 s" for as long as it is asked.
    const wait = { error: { status: 429 }, decision: { retry: true, delay: 10_000 } }
    expect(freeway.switchReason({ ...wait, failures: 2 })).toBeUndefined()
    expect(freeway.switchReason({ ...wait, failures: 3 })).toBe('failing')
    const response = { body: '{"error":{"code":"free_rate_limited"}}' }
    expect(
      freeway.switchReason({ ...wait, error: { status: 429, response }, failures: 1 }),
    ).toBeUndefined()
  })

  it('leaves a gateway whose own provider turned it down', () => {
    const body = '{"error":"Key limit exceeded (daily limit)","error_type":"upstream_error"}'
    const error = { status: 422, response: { body } }
    expect(freeway.switchReason({ error, failures: 1, decision: { retry: false } })).toBe('failing')
  })

  it('counts failures in a row, for each model and session', () => {
    const count = freeway.failureCounter()
    expect(count('ses_1', 'kilo/a', 0)).toBe(1)
    expect(count('ses_1', 'kilo/a', 10_000)).toBe(2)
    expect(count('ses_1', 'kilo/b', 10_000)).toBe(1)
    expect(count('ses_2', 'kilo/a', 10_000)).toBe(1)
    expect(count('ses_1', 'kilo/a', 10 * 60_000)).toBe(1)
  })

  it('pauses a model for as long as its provider asks, up to a day', () => {
    expect(freeway.pauseFor('quota', { retryAfterMs: 5 * 60_000 })).toBe(5 * 60_000)
    expect(freeway.pauseFor('quota', { retryAfterMs: 54 * HOUR_MS })).toBe(24 * HOUR_MS)
    expect(freeway.pauseFor('quota', {})).toBe(HOUR_MS)
  })

  it('does not take a router listed at price 0 for a free model', () => {
    expect(freeway.isFree(model('orcarouter/orcarouter/auto'))).toBe(false)
    expect(freeway.isFree(model('orcarouter/z-ai/glm-5.3-flash-free'))).toBe(true)
    expect(freeway.isFree(model('openrouter/z-ai/glm-5.3:free'))).toBe(true)
    expect(freeway.isFree(model('unknown/some-free'))).toBe(false)
    // A model from the person's own configuration has no price; only their router may lack one.
    expect(freeway.isFree({ ...model('freellmapi/auto'), cost: [] })).toBe(true)
    expect(freeway.isFree({ ...model('nvidia/some'), cost: [] })).toBe(false)
  })
})
