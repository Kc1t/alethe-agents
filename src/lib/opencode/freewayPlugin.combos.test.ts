import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  combo,
  createOpencode,
  DEEPSEEK,
  HY4,
  KILO_AUTO,
  load,
  PICKLE,
  stubLists,
} from './freewayPlugin.testUtils'

const WORK = 'freeway/work'
/** The active combo may use anything; the one for work keeps to two models. */
const COMBOS = {
  combos: [combo('recommended', [KILO_AUTO, DEEPSEEK]), combo('work', [HY4, DEEPSEEK], true)],
  active: 'recommended',
}
const FREE = [PICKLE, DEEPSEEK, HY4]

type Options = Parameters<typeof createOpencode>[1]

async function start(options: Options = {}, config: Record<string, unknown> = COMBOS) {
  const { default: plugin } = await load(config)
  const opencode = createOpencode(FREE, options)
  const stop = await plugin.setup(opencode.ctx)
  return { ...opencode, stop }
}

beforeEach(stubLists)

describe('the combos of Freeway', () => {
  it('are models that OpenCode lists, except one with nothing to use', async () => {
    const gone = combo('gone', ['nvidia/z-ai/glm-5.3'], true)
    const opencode = await start({}, { ...COMBOS, combos: [...COMBOS.combos, gone] })
    const listed = (await opencode.ctx.model.list()).data.filter(({ enabled }) => enabled)
    const names = listed.filter(({ providerID }) => providerID === 'freeway').map(({ id }) => id)
    expect(names).toEqual(['recommended', 'work'])
    opencode.stop()
  })

  it('leave a session that picked none on the active one', async () => {
    const opencode = await start()
    expect(opencode.selected()).toBe(KILO_AUTO)
    opencode.stop()
  })

  it('put a session on their best model as soon as it picks one', async () => {
    const opencode = await start()
    await opencode.pick(WORK)
    await vi.waitFor(() => expect(opencode.model()).toBe(HY4))
    opencode.stop()
  })

  it('answer a prompt that arrives before that', async () => {
    const opencode = await start({ sessionModel: WORK })
    await opencode.say({ text: 'hi' })
    expect(opencode.model()).toBe(HY4)
    opencode.stop()
  })

  it('are kept by the session when the quota ends, even with nothing left', async () => {
    const opencode = await start({ sessionModel: WORK })
    await opencode.say({ text: 'hi' })

    expect(await opencode.fail(HY4, 429)).toEqual({ retry: true, delay: 0 })
    expect(opencode.model()).toBe(DEEPSEEK)
    // Kilo is free, and first in the active combo, but not in this one.
    expect(await opencode.fail(DEEPSEEK, 429)).toEqual({ retry: false })
    expect(opencode.model()).toBe(DEEPSEEK)
    opencode.stop()
  })

  it('are left when the person picks a model by hand', async () => {
    const opencode = await start({ sessionModel: WORK })
    await opencode.say({ text: 'hi' })
    await opencode.pick(PICKLE)
    await opencode.fail(PICKLE, 429)
    expect(opencode.model()).toBe(KILO_AUTO)
    opencode.stop()
  })

  it('hold for the subagents of the session', async () => {
    const opencode = await start({ sessionModel: HY4, parentModel: HY4 })
    opencode.store.set('follows:parent', { combo: 'work', model: HY4 })
    await opencode.fail(HY4, 429)
    expect(opencode.model()).toBe(DEEPSEEK)
    opencode.stop()
  })

  it('move a prompt with an image to a model that sees it', async () => {
    const seeing = { sessionModel: WORK, seeing: [DEEPSEEK] }
    const opencode = await start(seeing)
    await opencode.say({ text: 'hi' })
    expect(opencode.model()).toBe(HY4)
    await opencode.say({ text: 'what is this?', files: [{ uri: 'data:image/png;base64,AA' }] })
    expect(opencode.model()).toBe(DEEPSEEK)
    opencode.stop()
  })

  it('that are gone, or that an agent names, do not stop the task', async () => {
    const deleted = await start({ sessionModel: 'freeway/deleted' })
    await deleted.say({ text: 'hi' })
    expect(deleted.model()).toBe(KILO_AUTO)
    deleted.stop()

    const named = await start({ sessionModel: PICKLE })
    expect(await named.fail(WORK, 0)).toEqual({ retry: true, delay: 0 })
    expect(named.model()).toBe(HY4)
    named.stop()
  })
})
