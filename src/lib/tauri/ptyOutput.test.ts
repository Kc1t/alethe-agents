import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { invoke, channels, FakeChannel } = vi.hoisted(() => {
  class FakeChannel {
    static next = 1
    id = FakeChannel.next++
    onmessage: (message: ArrayBuffer | string) => void = () => {}
  }
  const channels: FakeChannel[] = []
  const invoke = vi.fn(async (command: string, args: { output?: FakeChannel }) => {
    if (command === 'connect_pty_output' && args.output) channels.push(args.output)
  })
  return { invoke, channels, FakeChannel }
})
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: FakeChannel }))

import { listenPtyOutput, PTY_OUTPUT_DISCONNECT_GRACE_MS } from './ptyOutput'

const bytes = (...values: number[]) => new Uint8Array(values).buffer

describe('listenPtyOutput', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    invoke.mockClear()
    channels.length = 0
  })
  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('shares one channel per terminal and joins a character split between batches', async () => {
    const first = vi.fn()
    const second = vi.fn()
    const stopFirst = await listenPtyOutput('pty-a', first)
    const stopSecond = await listenPtyOutput('pty-a', second)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith('connect_pty_output', {
      id: 'pty-a',
      output: channels[0],
    })

    const channel = channels[0]
    channel.onmessage('\u001b[1mhi')
    channel.onmessage(bytes(0x61, 0xe2, 0x94))
    channel.onmessage(bytes(0x80, 0x62))
    expect(first.mock.calls.map(([text]) => text)).toEqual(['\u001b[1mhi', 'a', '─b'])
    expect(second).toHaveBeenCalledTimes(3)
    stopFirst()
    stopSecond()
  })

  it('disconnects only after the last listener has been gone for the grace period', async () => {
    const stop = await listenPtyOutput('pty-b', vi.fn())
    stop()
    stop()
    vi.advanceTimersByTime(PTY_OUTPUT_DISCONNECT_GRACE_MS - 1)
    const again = await listenPtyOutput('pty-b', vi.fn())
    vi.advanceTimersByTime(PTY_OUTPUT_DISCONNECT_GRACE_MS)
    expect(invoke).toHaveBeenCalledTimes(1)

    again()
    vi.advanceTimersByTime(PTY_OUTPUT_DISCONNECT_GRACE_MS)
    expect(invoke).toHaveBeenLastCalledWith('disconnect_pty_output', {
      id: 'pty-b',
      channelId: channels[0].id,
    })
  })

  it('keeps delivering to the other listeners when one throws', async () => {
    const failing = vi.fn(() => {
      throw new Error('listener failed')
    })
    const working = vi.fn()
    const stops = [await listenPtyOutput('pty-c', failing), await listenPtyOutput('pty-c', working)]
    const thrown: unknown[] = []
    const original = globalThis.queueMicrotask
    globalThis.queueMicrotask = (task) => {
      try {
        task()
      } catch (error) {
        thrown.push(error)
      }
    }
    try {
      channels[0].onmessage('x')
    } finally {
      globalThis.queueMicrotask = original
    }
    expect(working).toHaveBeenCalledWith('x')
    expect(thrown).toHaveLength(1)
    stops.forEach((stop) => stop())
  })

  it('rejects when the backend refuses and connects again on the next listen', async () => {
    invoke.mockRejectedValueOnce(new Error('no window'))
    await expect(listenPtyOutput('pty-d', vi.fn())).rejects.toThrow('no window')
    const stop = await listenPtyOutput('pty-d', vi.fn())
    expect(invoke).toHaveBeenCalledTimes(2)
    stop()
  })
})
