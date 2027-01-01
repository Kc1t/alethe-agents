import { readFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

import { vi } from 'vitest'

// The asset runs inside OpenCode, so it is loaded the way OpenCode does: as a plain ES module with
// the CONFIG line Rust writes.
const ASSET = resolve('src-tauri/assets/opencode-plugins/alethe-freeway.js')
export const DEEPSEEK = 'opencode/deepseek-v4.1-flash-free'
export const HY4 = 'opencode/hy4-flash-free'
export const PICKLE = 'opencode/big-pickle'
export const KILO_AUTO = 'kilo/kilo-auto/free'
export const PAID = 'anthropic/claude'

type Model = {
  id: string
  /** The name that the provider gets, when it is not the id. */
  modelID?: string
  providerID: string
  name: string
  enabled: boolean
  capabilities: { tools: boolean; input: string[] }
  cost: { input: number; output: number }[]
}
export type Message = {
  type: string
  model?: ModelRef
  content?: { type: string; text?: string }[]
  finish?: string
  error?: unknown
  files?: { mime: string }[]
}
type ModelRef = { providerID: string; id: string }
type ProviderInfo = { id: string; activation: string }
type OpencodeEvent = { type: string; data: unknown }
type Decision = { retry: boolean; delay?: number }
type RetryEvent = {
  sessionID: string
  model: ModelRef
  attempt: number
  error: {
    type?: string
    message?: string
    status?: number
    retryAfterMs?: number
    response?: { body: string }
  }
  decision: Decision
}
export type FreewayModule = {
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
  deadAnswer: (message: Message | undefined) => string | undefined
  untilStart: (body: ReadableStream<Uint8Array>, waitMs: number) => ReadableStream<Uint8Array>
  pauseFor: (reason: string, error: RetryEvent['error']) => number
}

export const model = (ref: string, price = 0): Model => {
  const [providerID, ...id] = ref.split('/')
  return {
    id: id.join('/'),
    providerID,
    name: ref,
    enabled: true,
    capabilities: { tools: true, input: ['text'] },
    cost: [{ input: price, output: price }],
  }
}

export const toRef = (ref: string) => {
  const { providerID, id } = model(ref)
  return { providerID, id }
}

export const refOf = (entry: ModelRef) => `${entry.providerID}/${entry.id}`

export async function load(config: Record<string, unknown> = {}): Promise<FreewayModule> {
  const full = { model: null, combos: [], active: null, statePath: null, ...config }
  const source = readFileSync(ASSET, 'utf8').replace(
    /^const CONFIG = .*$/m,
    () => `const CONFIG = ${JSON.stringify(full)}`,
  )
  const url = `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
  return (await import(/* @vite-ignore */ url)) as FreewayModule
}

/** Tries again when a file turns up meanwhile: the plugin may still be writing its state. */
export const removeFolder = (folder: string) =>
  vi.waitFor(() => rmSync(folder, { recursive: true, force: true }))

export type Combo = {
  id: string
  name: string
  order: string[]
  strict: boolean
  /** Seconds a model may take to start. */
  wait?: number
}

export const combo = (id: string, order: string[], strict = false): Combo => ({
  id,
  name: id,
  order,
  strict,
})

/** The pieces of OpenCode's plugin context that Freeway touches. */
export function createOpencode(
  refs: string[],
  {
    owns = [] as string[],
    /** Providers that are on because opencode.json names them, without a key. */
    keyless = [] as string[],
    sessionModel = DEEPSEEK,
    disabled = [] as string[],
    seeing = [] as string[],
    /** Models that cannot call tools. */
    talking = [] as string[],
    messages = [] as Message[],
    /** What the session `s1` was started by, and the model that one is on. */
    parentModel = undefined as string | undefined,
    /** The model the person set for titles in opencode.json. */
    titleModel = undefined as string | undefined,
  } = {},
) {
  const store = new Map<string, unknown>()
  const catalog = new Map<string, Map<string, Model>>()
  for (const ref of [...refs, PAID]) {
    const entry = { ...model(ref, ref === PAID ? 3 : 0), enabled: !disabled.includes(ref) }
    if (seeing.includes(ref)) entry.capabilities.input = ['text', 'image']
    entry.capabilities.tools = !talking.includes(ref)
    const known = catalog.get(entry.providerID) ?? new Map<string, Model>()
    catalog.set(entry.providerID, known.set(entry.id, entry))
  }
  catalog.set('kilo', new Map())
  const active = new Set([...catalog.keys()].filter((id) => id !== 'kilo'))
  // OpenCode turns the others on once they have a key.
  const isOpen = (id: string) => ['opencode', 'kilo', 'freellmapi', ...keyless].includes(id)
  const keys = new Set([...owns, ...[...active].filter((id) => !isOpen(id))])
  /** What the person can connect, and how. The ones above come with OpenCode. */
  const integrations = new Map(
    [...catalog.keys()].map((id) => [id, { name: id, methods: [] as unknown[] }]),
  )
  let selected = ''
  const settings = new Map<string, Record<string, unknown>>()
  const hooks = new Map<string, (event: unknown) => Promise<void>>()
  let applyProviders = () => {}
  let applyModels = () => {}
  const list = () => [...active].flatMap((id) => [...(catalog.get(id)?.values() ?? [])])
  const sessions = new Map([
    ['s1', { model: sessionModel, parentID: parentModel && 'parent' }],
    ['parent', { model: parentModel ?? '', parentID: undefined }],
    ['s2', { model: sessionModel, parentID: undefined }],
  ])
  const subscribers = new Set<(event: OpencodeEvent) => void>()
  const emit = (type: string, data: unknown = {}) => {
    for (const send of subscribers) send({ type, data })
  }
  const switchModel = vi.fn(async (change: { sessionID: string; model: ModelRef }) => {
    const session = sessions.get(change.sessionID)
    if (session) session.model = refOf(change.model)
    emit('session.model.selected', { sessionID: change.sessionID, model: change.model })
  })
  const synthetic = vi.fn()

  const ctx = {
    storage: {
      get: async (key: string) => store.get(key),
      set: async (key: string, value: unknown) => void store.set(key, value),
    },
    agent: {
      get: async () => ({ data: { model: titleModel && toRef(titleModel) } }),
    },
    integration: {
      transform: async (edit: (editor: unknown) => void) =>
        edit({
          get: (id: string) => integrations.get(id),
          update: (id: string, change: (integration: { name: string }) => void) => {
            const integration = integrations.get(id) ?? { name: id, methods: [] }
            change(integration)
            integrations.set(id, integration)
          },
          method: {
            update: ({ integrationID, method }: { integrationID: string; method: unknown }) =>
              integrations.get(integrationID)?.methods.push(method),
          },
        }),
      connection: {
        active: async (id: string) => (keys.has(id) ? { id: 'mine' } : undefined),
      },
    },
    provider: {
      list: async () => ({
        data: [...catalog.keys()].map((id) => ({ id, settings: settings.get(id) })),
      }),
      reload: vi.fn(async () => {
        applyProviders()
        applyModels()
        emit('model.updated')
      }),
      transform: async (edit: (editor: unknown) => void) => {
        const known = [...catalog]
        const own = [...settings]
        // Every time over what was there without the plugin, as OpenCode does
        applyProviders = () => {
          catalog.clear()
          settings.clear()
          for (const [id, models] of known) catalog.set(id, new Map(models))
          for (const [id, value] of own) settings.set(id, value)
          edit({
            get: (id: string) => {
              const models = catalog.get(id)
              return models && { models }
            },
            add: ({ info, models }: { info: ProviderInfo; models: Model[] }) => {
              catalog.set(info.id, new Map(models.map((entry) => [entry.id, entry])))
              // "auto" waits for a key, as long as there is a place for one.
              const isOn = info.activation === 'enabled' || !integrations.has(info.id)
              if (isOn || keys.has(info.id)) active.add(info.id)
            },
            update: (id: string, change: (provider: Record<string, unknown>) => void) => {
              // One that is not there comes to be, with no models
              if (!catalog.has(id)) catalog.set(id, new Map())
              const provider: Record<string, unknown> = { settings: settings.get(id) }
              change(provider)
              settings.set(id, provider.settings as Record<string, unknown>)
              if (provider.activation === 'enabled') active.add(id)
            },
            models: {
              remove: (id: string, name: string) => catalog.get(id)?.delete(name),
              set: (id: string, models: Model[]) =>
                catalog.set(id, new Map(models.map((entry) => [entry.id, entry]))),
            },
          })
        }
        applyProviders()
      },
    },
    model: {
      list: async () => ({ data: list() }),
      default: async () => ({ data: undefined }),
      reload: async () => {
        applyModels()
        emit('model.updated')
      },
      transform: async (edit: (editor: unknown) => void) => {
        applyModels = () =>
          edit({
            list,
            update: (provider: string, id: string, change: (entry: Model) => void) => {
              const entry = catalog.get(provider)?.get(id)
              if (entry) change(entry)
            },
            default: { set: (provider: string, id: string) => (selected = `${provider}/${id}`) },
          })
        applyModels()
      },
    },
    event: {
      subscribe: async function* ({ types, signal }: { types: string[]; signal: AbortSignal }) {
        const queue: OpencodeEvent[] = []
        let wake = () => {}
        subscribers.add((event) => {
          if (types.includes(event.type)) queue.push(event)
          wake()
        })
        signal.addEventListener('abort', () => wake())
        while (!signal.aborted) {
          const next = queue.shift()
          if (next) yield next
          else await new Promise<void>((resolve) => (wake = resolve))
        }
      },
    },
    session: {
      get: async ({ sessionID }: { sessionID: string }) => {
        const session = sessions.get(sessionID)
        return { id: sessionID, parentID: session?.parentID, model: toRef(session?.model ?? '') }
      },
      context: async () => messages,
      switchModel,
      synthetic,
      hook: async (name: string, run: (event: unknown) => Promise<void>) =>
        void hooks.set(name, run),
    },
  }

  const fail = async (ref: string, status: number, patch: Partial<RetryEvent> = {}) => {
    const event: RetryEvent = {
      sessionID: 's1',
      model: toRef(ref),
      attempt: 2,
      error: { status },
      decision: { retry: true, delay: 15 * 60 * 1000 },
      ...patch,
    }
    await hooks.get('retry')?.(event)
    return event.decision
  }
  /** Gives OpenCode a key while it runs, as the panel does. */
  const connect = (id: string) => {
    active.add(id)
    keys.add(id)
    emit('credential.switched', { integrationID: id, credentialID: 'mine' })
    emit('model.updated')
  }
  /** Picks a model the way the person does, in the list of OpenCode. */
  const pick = (ref: string, sessionID = 's1') => switchModel({ sessionID, model: toRef(ref) })
  /** Sends a request to the model a session is on, and gives what its plugins make of the answer. */
  const request = async (response: Response, sessionID = 's1') => {
    const session = { sessionID, kind: 'primary' }
    const event = { ...session, model: toRef(sessions.get(sessionID)?.model ?? ''), response }
    await hooks.get('experimental.model.resolve')?.(event)
    const limits = settings.get(event.model.providerID)
    await hooks.get('http.request')?.(event)
    await hooks.get('http.response')?.(event)
    return { limits, response: event.response }
  }
  /** The model that names the session, when OpenCode picked `small` for that. */
  const nameWith = async (small: string, sessionID = 's1') => {
    const event = { sessionID, agent: 'title', kind: 'title', model: toRef(small) }
    await hooks.get('experimental.model.resolve')?.(event)
    return refOf(event.model)
  }
  return {
    ctx,
    store,
    nameWith,
    integrations,
    connect,
    fail,
    pick,
    say: (prompt: { text: string; files?: { uri: string }[] }) =>
      hooks.get('prompt')?.({ sessionID: 's1', prompt }),
    model: (sessionID = 's1') => sessions.get(sessionID)?.model,
    request,
    settings,
    switchModel,
    synthetic,
    finish: () => hooks.get('experimental.idle')?.({ sessionID: 's1', background: [] }),
    selected: () => selected,
    sentAs: (ref: string) => list().find((entry) => refOf(entry) === ref)?.modelID,
    refs: () => list().map(refOf),
  }
}

const answer = (data: unknown[]) => ({ ok: true, json: async () => ({ data }) })

/** Both public lists, as they answer now. */
export function stubLists() {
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
}
