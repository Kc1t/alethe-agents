import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

// The asset runs inside OpenCode, so it is loaded the way OpenCode does: as a plain ES module.
const ASSET = resolve('src-tauri/assets/opencode-plugins/alethe-bridge.js')

type Permission = { action: string; effect: string }
type BridgeModule = { default: { setup: (ctx: unknown) => Promise<() => void> } }

async function load(): Promise<BridgeModule> {
  const source = readFileSync(ASSET, 'utf8')
  return import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(source)}`)
}

async function* stream(events: Iterable<unknown> | AsyncIterable<unknown>) {
  yield* events
}

function fakeOpenCode(events: Iterable<unknown> | AsyncIterable<unknown> = []) {
  const commands: string[] = []
  const servers = new Map<string, unknown>()
  let evaluate: ((request: Permission) => void) | undefined
  const ctx = {
    permission: {
      hook: vi.fn(async (_name: string, hook: (request: Permission) => void) => {
        evaluate = hook
      }),
    },
    command: {
      transform: async (change: (draft: { add: (command: { name: string }) => void }) => void) =>
        change({ add: ({ name }) => commands.push(name) }),
    },
    mcp: { transform: async (change: (draft: typeof servers) => void) => change(servers) },
    event: { subscribe: vi.fn(() => stream(events)) },
    model: {
      list: async () => ({ data: [{ providerID: 'opencode', id: 'hy4', name: 'Hy4 Free' }] }),
    },
  }
  const effectOf = (action: string, effect: string) => {
    const request = { action, effect }
    evaluate?.(request)
    return request.effect
  }
  return { ctx, commands, servers, effectOf }
}

describe('the bridge plugin', () => {
  let folder: string | undefined

  afterEach(() => {
    vi.unstubAllEnvs()
    if (folder) rmSync(folder, { recursive: true, force: true })
    folder = undefined
  })

  it('does nothing in an OpenCode that Alethe did not start', async () => {
    const { ctx, commands, servers } = fakeOpenCode()
    await (await load()).default.setup(ctx)
    expect(ctx.permission.hook).not.toHaveBeenCalled()
    expect(ctx.event.subscribe).not.toHaveBeenCalled()
    expect(commands).toEqual([])
    expect(servers.size).toBe(0)
  })

  it('makes a chat ask before anything but reading, and never loosens a rule', async () => {
    vi.stubEnv('ALETHE_CHAT_GUARD', '1')
    const { ctx, commands, effectOf } = fakeOpenCode()
    await (await load()).default.setup(ctx)
    expect(commands).toEqual(['alethe-guard'])
    for (const action of ['shell', 'edit', 'webfetch', 'external_directory', 'something_new'])
      expect(effectOf(action, 'allow')).toBe('ask')
    for (const action of ['read', 'glob', 'grep', 'question'])
      expect(effectOf(action, 'allow')).toBe('allow')
    expect(effectOf('shell', 'deny')).toBe('deny')
    expect(effectOf('read', 'ask')).toBe('ask')
  })

  it('gives a chat the tools of Alethe, from the file that Claude Code takes too', async () => {
    folder = mkdtempSync(join(tmpdir(), 'alethe-bridge-'))
    const file = join(folder, 'mcp.json')
    const headers = { 'X-Alethe-Token': 'secret', 'X-Alethe-Planner': 'chat-c' }
    const alethe = { type: 'http', url: 'http://127.0.0.1:9123/mcp', headers }
    writeFileSync(file, JSON.stringify({ mcpServers: { alethe } }))
    vi.stubEnv('ALETHE_MCP_CONFIG', file)
    const { ctx, servers } = fakeOpenCode()
    await (await load()).default.setup(ctx)
    expect(servers.get('alethe')).toMatchObject({
      type: 'remote',
      url: alethe.url,
      headers,
      codemode: false,
    })
  })

  it('still guards the chat when those tools cannot be added', async () => {
    vi.stubEnv('ALETHE_CHAT_GUARD', '1')
    vi.stubEnv('ALETHE_MCP_CONFIG', join(tmpdir(), 'alethe-no-such-file.json'))
    const { ctx, commands, servers } = fakeOpenCode()
    await (await load()).default.setup(ctx)
    expect(commands).toEqual(['alethe-guard'])
    expect(servers.size).toBe(0)
  })

  it('writes the model of the last step for Alethe to read', async () => {
    folder = mkdtempSync(join(tmpdir(), 'alethe-bridge-'))
    const file = join(folder, 'model.json')
    vi.stubEnv('ALETHE_MODEL_FILE', file)
    const step = (id: string) => ({ data: { model: { providerID: 'opencode', id } } })
    const { ctx } = fakeOpenCode([step('unlisted'), { data: {} }, step('hy4')])
    await (await load()).default.setup(ctx)
    await vi.waitFor(() =>
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
        id: 'opencode/hy4',
        name: 'Hy4 Free',
      }),
    )
  })

  it('goes on reporting the model after a write that failed', async () => {
    folder = mkdtempSync(join(tmpdir(), 'alethe-bridge-'))
    const file = join(folder, 'model.json')
    vi.stubEnv('ALETHE_MODEL_FILE', file)
    // A folder in the way fails the rename, as a file someone has open does on Windows
    mkdirSync(join(file, 'busy'), { recursive: true })
    const step = { data: { model: { providerID: 'opencode', id: 'hy4' } } }
    async function* steps() {
      yield step
      await vi.waitFor(() => expect(existsSync(`${file}.tmp`)).toBe(true))
      rmSync(file, { recursive: true })
      yield step
    }
    const { ctx } = fakeOpenCode(steps())
    await (await load()).default.setup(ctx)
    await vi.waitFor(() =>
      expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ id: 'opencode/hy4' }),
    )
  })
})
