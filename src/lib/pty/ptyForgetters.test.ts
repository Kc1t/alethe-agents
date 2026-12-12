import { describe, expect, it, vi } from 'vitest'

import { forgetPty, onPtyForgotten } from './ptyForgetters'

describe('pty forgetters', () => {
  it('runs every registered forgetter with the closed pty id until it is removed', () => {
    const first = vi.fn()
    const second = vi.fn()
    const removeFirst = onPtyForgotten(first)
    const removeSecond = onPtyForgotten(second)

    forgetPty('pty-1')
    removeFirst()
    forgetPty('pty-2')
    removeSecond()

    expect(first.mock.calls).toEqual([['pty-1']])
    expect(second.mock.calls).toEqual([['pty-1'], ['pty-2']])
  })
})
