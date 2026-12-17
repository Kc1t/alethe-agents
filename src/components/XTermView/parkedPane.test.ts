import './useXtermSession.testUtils'

import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as tauri from '../../lib/tauri'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useXtermSession } from './useXtermSession'
import { params } from './useXtermSession.testUtils'

function parkPty(ptyId: string): void {
  useTerminalsStore.getState().registerPty(ptyId)
  useTerminalsStore.getState().markSuspended(ptyId)
}

describe('a parked pane', () => {
  beforeEach(() => {
    vi.mocked(tauri.spawnPty).mockClear()
    useTerminalsStore.getState().reset()
  })

  it('stays parked when its view mounts again', async () => {
    parkPty('pty-0')
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    expect(tauri.spawnPty).not.toHaveBeenCalled()
    expect(useTerminalsStore.getState().byPtyId['pty-0']?.parked).toBe(true)
  })

  it('resumes when the user asked for it', async () => {
    parkPty('pty-0')
    const input = { ...params(), resumeParked: true }
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(tauri.spawnPty).toHaveBeenCalledTimes(1))
  })
})
