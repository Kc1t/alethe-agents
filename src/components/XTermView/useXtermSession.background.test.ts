import './useXtermSession.testUtils'

import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as tauri from '../../lib/tauri'
import {
  endLaunch,
  expectLaunch,
  isBackgroundLaunch,
  launchOutcome,
  startedWithMessage,
} from '../../lib/terminals/agentLaunches'
import { useProjectsStore } from '../../stores/projectsStore'
import { useXtermSession } from './useXtermSession'
import { pane, params } from './useXtermSession.testUtils'

afterEach(() => endLaunch('tab-0'))

describe('a terminal opened for an agent', () => {
  it('starts with its message as an argument, and types nothing', async () => {
    expectLaunch('tab-0', { firstMessage: 'Fix "the cart"\nthen stop' })
    const outcome = launchOutcome('tab-0')
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))

    await expect(outcome).resolves.toBeUndefined()
    expect(tauri.spawnPty).toHaveBeenCalledTimes(1)
    expect(tauri.spawnPty).toHaveBeenCalledWith(
      expect.objectContaining({ firstMessage: 'Fix "the cart"\nthen stop' }),
    )
    expect(startedWithMessage('tab-0')).toBe(true)
    expect(pane.ptyWrites).toEqual([])
    // From here on it is a terminal like any other, which takes the keyboard when it is opened.
    await waitFor(() => expect(isBackgroundLaunch('tab-0')).toBe(false))
  })

  it('starts with the trusted folders of this computer, whoever opened it', async () => {
    const { preferences, setPreferences } = useProjectsStore.getState()
    const { orchestration } = preferences
    setPreferences({ orchestration: { ...orchestration, trustedFolders: ['D:/repo'] } })
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    const [options] = vi.mocked(tauri.spawnPty).mock.calls[0]
    expect(options.trustedFolders).toEqual(['D:/repo'])
    setPreferences({ orchestration })
  })

  it('sends no message for a terminal the person opens', async () => {
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    const [options] = vi.mocked(tauri.spawnPty).mock.calls[0]
    expect(options.firstMessage).toBeUndefined()
  })

  it('says why it could not start', async () => {
    vi.mocked(tauri.spawnPty).mockRejectedValueOnce(new Error('no memory'))
    expectLaunch('tab-0', { firstMessage: 'Fix the cart' })
    const outcome = launchOutcome('tab-0')
    const input = params()
    renderHook(() => useXtermSession(input))
    await expect(outcome).rejects.toThrow('no memory')
    expect(startedWithMessage('tab-0')).toBe(false)
  })
})
