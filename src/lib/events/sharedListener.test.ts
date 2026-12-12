import { describe, expect, it, vi } from 'vitest'

import { createSharedListener } from './sharedListener'

function nativeSource() {
  const emits: Array<(payload: string) => void> = []
  const unlistens: Array<ReturnType<typeof vi.fn>> = []
  const resolvers: Array<() => void> = []
  const attach = vi.fn((emit: (payload: string) => void) => {
    emits.push(emit)
    const unlisten = vi.fn()
    unlistens.push(unlisten)
    return new Promise<() => void>((resolve) => {
      resolvers.push(() => resolve(unlisten))
    })
  })
  return {
    attach,
    emits,
    unlistens,
    resolve: () => {
      for (const resolve of resolvers.splice(0)) resolve()
    },
  }
}

describe('createSharedListener', () => {
  it('attaches one native listener for many handlers and fans payloads out', async () => {
    const source = nativeSource()
    const shared = createSharedListener<string>(source.attach)
    const first = vi.fn()
    const second = vi.fn()
    const a = shared.add(first)
    const b = shared.add(second)
    source.resolve()
    await a.ready

    source.emits[0]('hello')

    expect(source.attach).toHaveBeenCalledTimes(1)
    expect(first).toHaveBeenCalledWith('hello')
    expect(second).toHaveBeenCalledWith('hello')
    a.remove()
    b.remove()
  })

  it('detaches when the last handler leaves and attaches again for the next one', async () => {
    const source = nativeSource()
    const shared = createSharedListener<string>(source.attach)
    const a = shared.add(vi.fn())
    source.resolve()
    await a.ready
    a.remove()
    a.remove()

    expect(source.unlistens[0]).toHaveBeenCalledTimes(1)
    expect(shared.size()).toBe(0)

    const handler = vi.fn()
    const b = shared.add(handler)
    source.resolve()
    await b.ready
    expect(source.attach).toHaveBeenCalledTimes(2)
    b.remove()
  })

  it('unlistens a session removed before its attach resolved, and keeps it from delivering', async () => {
    const source = nativeSource()
    const shared = createSharedListener<string>(source.attach)
    const stale = vi.fn()
    const a = shared.add(stale)
    a.remove()

    const fresh = vi.fn()
    const b = shared.add(fresh)
    source.resolve()
    await b.ready

    expect(source.unlistens[0]).toHaveBeenCalledTimes(1)
    source.emits[0]('late')
    expect(stale).not.toHaveBeenCalled()
    expect(fresh).not.toHaveBeenCalled()
    source.emits[1]('current')
    expect(fresh).toHaveBeenCalledWith('current')
    b.remove()
  })
})
