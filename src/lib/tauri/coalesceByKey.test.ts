import { describe, expect, it, vi } from 'vitest'

import { createKeyedCoalescer } from './coalesceByKey'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('createKeyedCoalescer', () => {
  it('shares one in-flight request per key', async () => {
    const coalescer = createKeyedCoalescer<string>()
    const gate = deferred<string>()
    const start = vi.fn(() => gate.promise)

    const first = coalescer.run('/repo', start)
    const second = coalescer.run('/repo', start)
    expect(start).toHaveBeenCalledTimes(1)
    expect(coalescer.inFlight()).toBe(1)

    gate.resolve('clean')
    await expect(first).resolves.toBe('clean')
    await expect(second).resolves.toBe('clean')
    expect(coalescer.inFlight()).toBe(0)
  })

  it('keeps different keys apart', () => {
    const coalescer = createKeyedCoalescer<string>()
    const start = vi.fn(() => new Promise<string>(() => undefined))
    coalescer.run('/a', start)
    coalescer.run('/b', start)
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('starts a new request once the previous one settled', async () => {
    const coalescer = createKeyedCoalescer<string>()
    const start = vi.fn(async () => 'ok')
    await coalescer.run('/repo', start)
    await coalescer.run('/repo', start)
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('does not join a request that started before a write', async () => {
    const coalescer = createKeyedCoalescer<string>()
    const before = deferred<string>()
    const after = deferred<string>()
    const start = vi.fn().mockReturnValueOnce(before.promise).mockReturnValueOnce(after.promise)

    const stale = coalescer.run('/repo', start)
    coalescer.invalidate()
    const fresh = coalescer.run('/repo', start)
    expect(start).toHaveBeenCalledTimes(2)

    after.resolve('after')
    before.resolve('before')
    await expect(stale).resolves.toBe('before')
    await expect(fresh).resolves.toBe('after')
    expect(coalescer.inFlight()).toBe(0)
  })

  it('clears a failed request so the next call retries', async () => {
    const coalescer = createKeyedCoalescer<string>()
    const start = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce('ok')
    await expect(coalescer.run('/repo', start)).rejects.toThrow('busy')
    await expect(coalescer.run('/repo', start)).resolves.toBe('ok')
  })
})
