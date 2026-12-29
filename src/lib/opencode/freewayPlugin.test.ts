import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// The asset runs inside OpenCode, so it is loaded the way OpenCode does: as a plain ES module with
// the CONFIG line Rust writes.
const ASSET = resolve('src-tauri/assets/opencode-plugins/alethe-freeway.js')
const HOUR_MS = 60 * 60 * 1000
const DEEPSEEK = 'opencode/deepseek-v4.1-flash-free'
const HY4 = 'opencode/hy4-flash-free'
const PICKLE = 'opencode/big-pickle'
const KILO_AUTO = 'kilo/kilo-auto/free'
const PAID = 'anthropic/claude'

type Model = {
  id: string
  providerID: string
  name: string
  enabled: boolean
  capabilities: { tools: boolean }
  cost: { input: number; output: number }[]
}
type Decision = { retry: boolean; delay?: number }
type RetryEvent = {
  sessionID: string
  model: { providerID: string; id: string }
  attempt: number
  error: { status?: number; retryAfterMs?: number; response?: { body: string } }
  decision: Decision
}
type FreewayModule = {
  default: { setup: (ctx: unknown) => Promise<() => void> }
  isFree: (model: Model, live?: unknown) => boolean
  rankFree: (
    models: Model[],
    options: { chosen: string | null; order: string[]; strict: boolean; now: number },
  ) => Model[]
  switchReason: (
    failure: Pick<RetryEvent, 'error' | 'decision'> & { failures: number },
  ) => string | undefined
  failureCounter: () => (sessionID: string, model: string, now: number) => number
  pauseFor: (reason: string, error: RetryEvent['error']) => number
}

const model = (ref: string, price = 0): Model => {
  const [providerID, ...id] = ref.split('/')
  return {
    id: id.join('/'),
    providerID,
    name: ref,
    enabled: true,
    capabilities: { tools: true },
    cost: [{ input: price, output: price }],
  }
}

const refOf = (entry: { providerID: string; id: string }) => `${entry.providerID}/${entry.id}`

async function load(config: Record<string, unknown> = {}): Promise<FreewayModule> {
  const full = { model: null, order: [], strict: false, statePath: null, ...config }
  const source = readFileSync(ASSET, 'utf8').replace(
    /^const CONFIG = .*$/m,
    () => `const CONFIG = ${JSON.stringify(full)}`,
  )
  const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
  return (await import(/* @vite-ignore */ url)) as FreewayModule
}

/** The pieces of OpenCode's plugin context that Freeway touches. */
function createOpencode(
  refs: string[],
  { ownsKilo = false, sessionModel = DEEPSEEK, disabled = [] as string[] } = {},
) {
  const store = new Map<string, unknown>()
  const catalog = new Map<string, Map<string, Model>>()
  for (const ref of [...refs, PAID]) {
    const entry = { ...model(ref, ref === PAID ? 3 : 0), enabled: !disabled.includes(ref) }
    const known = catalog.get(entry.providerID) ?? new Map<string, Model>()
    catalog.set(entry.providerID, known.set(entry.id, entry))
  }
  catalog.set('kilo', new Map())
  const active = new Set([...catalog.keys()].filter((id) => id !== 'kilo'))
  let selected = ''
  let onRetry: ((event: RetryEvent) => Promise<void>) | undefined
  let applyModels = () => {}
  const list = () => [...active].flatMap((id) => [...(catalog.get(id)?.values() ?? [])])
  const switchModel = vi.fn()

  const ctx = {
    storage: {
      get: async (key: string) => store.get(key),
      set: async (key: string, value: unknown) => void store.set(key, value),
    },
    integration: { connection: { active: async () => (ownsKilo ? { id: 'mine' } : undefined) } },
    provider: {
      reload: async () => {},
      transform: async (edit: (editor: unknown) => void) =>
        edit({
          get: (id: string) => ({ models: catalog.get(id) ?? new Map() }),
          update: (id: string, change: (provider: Record<string, unknown>) => void) => {
            const provider: Record<string, unknown> = {}
            change(provider)
            if (provider.activation === 'enabled') active.add(id)
          },
          models: {
            remove: (id: string, name: string) => catalog.get(id)?.delete(name),
            set: (id: string, models: Model[]) =>
              catalog.set(id, new Map(models.map((entry) => [entry.id, entry]))),
          },
        }),
    },
    model: {
      list: async () => ({ data: list() }),
      default: async () => ({ data: undefined }),
      reload: async () => applyModels(),
      transform: async (edit: (editor: unknown) => void) => {
        applyModels = () =>
          edit({
            list,
            default: { set: (provider: string, id: string) => (selected = `${provider}/${id}`) },
          })
        applyModels()
      },
    },
    session: {
      get: async () => {
        const [providerID, ...id] = sessionModel.split('/')
        return { model: { providerID, id: id.join('/') } }
      },
      switchModel,
      hook: async (_name: string, run: (event: RetryEvent) => Promise<void>) =>
        void (onRetry = run),
    },
  }

  const fail = async (ref: string, status: number, patch: Partial<RetryEvent> = {}) => {
    const { providerID, id } = model(ref)
    const event: RetryEvent = {
      sessionID: 's1',
      model: { providerID, id },
      attempt: 2,
      error: { status },
      decision: { retry: true, delay: 15 * 60 * 1000 },
      ...patch,
    }
    await onRetry?.(event)
    return event.decision
  }
  return { ctx, store, fail, switchModel, selected: () => selected, refs: () => list().map(refOf) }
}

const answer = (data: unknown[]) => ({ ok: true, json: async () => ({ data }) })

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.includes('kilo.ai')
        ? answer([
            { id: 'kilo-auto/free', name: 'Auto', isFree: true, supported_parameters: ['tools'] },
            { id: 'chat-only:free', name: 'Chat', isFree: true, supported_parameters: [] },
            { id: 'paid', name: 'Paid', isFree: false, supported_parameters: ['tools'] },
          ])
        : answer([DEEPSEEK, HY4, PICKLE].map((ref) => ({ id: ref.slice('opencode/'.length) }))),
    ),
  )
  return () => vi.unstubAllGlobals()
})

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
    const opencode = createOpencode([DEEPSEEK], { ownsKilo: true })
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
        },
    )
    stop()
    rmSync(folder, { recursive: true, force: true })
    expect(state.current).toBe(HY4)
    expect(state.models.map((entry) => entry.ref)).toEqual([HY4, KILO_AUTO])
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

  describe('in private mode', () => {
    const PRIVATE = { order: [DEEPSEEK, HY4], strict: true }

    it('neither offers Kilo nor falls back to a model outside the list', async () => {
      const { default: plugin } = await load(PRIVATE)
      const opencode = createOpencode([PICKLE, DEEPSEEK, HY4])
      const stop = await plugin.setup(opencode.ctx)
      expect(opencode.refs()).not.toContain(KILO_AUTO)

      expect(await opencode.fail(DEEPSEEK, 429)).toEqual({ retry: true, delay: 0 })
      stop()
    })

    it('keeps away from models that train on the code when it gets no list', async () => {
      const { default: plugin, rankFree } = await load({ strict: true })
      const opencode = createOpencode([PICKLE, KILO_AUTO, HY4], { ownsKilo: true })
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

  it('moves on when only the free tier refuses the size of a request', () => {
    const decision = { retry: false }
    const body = '{"error":{"code":"free_rate_limited"}}'
    const failure = { error: { status: 400, response: { body } }, failures: 1, decision }
    expect(freeway.switchReason(failure)).toBe('failing')
    // Any other bad request would fail the same way on every model.
    expect(freeway.switchReason({ error: { status: 400 }, failures: 1, decision })).toBeUndefined()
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
  })
})
