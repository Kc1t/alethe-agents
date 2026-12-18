import { describe, expect, it, vi } from 'vitest'

const forget = vi.hoisted(() => vi.fn())
vi.mock('../../lib/tauri', () => ({ forgetCliLauncher: forget }))

import { useUiStore } from '../../stores/uiStore'
import { noteLaunchFailure, noteUnavailableCwd, unavailableCwdOf } from './launchFailure'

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

describe('unavailableCwdOf', () => {
  it('reads the folder out of a cwd_unavailable rejection', () => {
    expect(unavailableCwdOf('cwd_unavailable:D:/missing-project')).toBe('D:/missing-project')
    expect(unavailableCwdOf(new Error('cwd_unavailable: /gone '))).toBe('/gone')
  })

  it('leaves any other failure alone', () => {
    expect(unavailableCwdOf('spawn failed')).toBeNull()
    expect(unavailableCwdOf(new Error('not found'))).toBeNull()
  })
})

describe('noteUnavailableCwd', () => {
  it('names the folder in the pane and in a toast, and keeps the cached launcher', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    useUiStore.setState({ toasts: [] })
    forget.mockClear()
    const line = noteUnavailableCwd('claude', '/gone')
    expect(line).toContain('/gone')
    const toast = useUiStore.getState().toasts.at(-1)
    expect(toast?.title).toBe('Project folder unavailable')
    expect(toast?.body).toContain('/gone')
    expect(forget).not.toHaveBeenCalled()
  })
})
