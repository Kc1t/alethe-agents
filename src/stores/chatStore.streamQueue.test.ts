import { describe, expect, it } from 'vitest'

import { createStreamQueue, isStreamDelta } from './chatStore.streamQueue'

type State = { conv: string; live: number }

function setup() {
  const state: State = { conv: '', live: 0 }
  const applied: string[] = []
  const frames: (() => void)[] = []
  const queue = createStreamQueue<string, number>(
    (id, change) => {
      applied.push(id)
      const next = change(state.conv, state.live)
      state.conv = next.conv
      state.live = next.live
    },
    (run) => frames.push(run),
  )
  const append = (text: string) => (conv: string, live: number) => ({
    conv: conv + text,
    live: live + 1,
  })
  return { state, applied, frames, queue, append }
}

describe('createStreamQueue', () => {
  it('applies every queued change in order as one update on the next frame', () => {
    const { state, applied, frames, queue, append } = setup()
    queue.push('a', append('he'))
    queue.push('a', append('ll'))
    queue.push('a', append('o'))
    expect(state.conv).toBe('')
    expect(frames).toHaveLength(1)
    frames[0]()
    expect(state).toEqual({ conv: 'hello', live: 3 })
    expect(applied).toEqual(['a'])
  })

  it('flushes queued changes before a change that is applied at once', () => {
    const { state, frames, queue, append } = setup()
    queue.push('a', append('draft '))
    queue.update('a', append('done'))
    expect(state.conv).toBe('draft done')
    frames[0]()
    expect(state.conv).toBe('draft done')
  })

  it('schedules a new frame after a flush', () => {
    const { frames, queue, append } = setup()
    queue.push('a', append('x'))
    frames[0]()
    queue.push('a', append('y'))
    expect(frames).toHaveLength(2)
  })
})

describe('isStreamDelta', () => {
  it('batches Claude stream events only', () => {
    expect(isStreamDelta('claude', { type: 'stream_event' })).toBe(true)
    expect(isStreamDelta('claude', { type: 'result' })).toBe(false)
  })

  it('batches Codex delta notifications only', () => {
    expect(isStreamDelta('codex', { method: 'item/agentMessage/delta' })).toBe(true)
    expect(isStreamDelta('codex', { method: 'item/reasoning/textDelta' })).toBe(true)
    expect(isStreamDelta('codex', { method: 'turn/completed' })).toBe(false)
    expect(isStreamDelta('codex', { id: 3, method: 'item/agentMessage/delta' })).toBe(false)
  })
})
