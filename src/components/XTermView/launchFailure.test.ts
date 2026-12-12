import { describe, expect, it, vi } from 'vitest'

const forget = vi.hoisted(() => vi.fn())
vi.mock('../../lib/tauri', () => ({ forgetCliLauncher: forget }))

import { noteLaunchFailure } from './launchFailure'

describe('noteLaunchFailure', () => {
  it('explains the failure, points at restart and forgets the cached launcher', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(noteLaunchFailure('claude', new Error('not found'))).toBe(
      "Couldn't start this terminal: not found\r\nChoose Restart in the terminal's menu to try again.",
    )
    expect(forget).toHaveBeenCalledWith('claude')
    forget.mockClear()
    noteLaunchFailure(null, 'boom')
    expect(forget).not.toHaveBeenCalled()
  })
})
