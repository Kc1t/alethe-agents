import './useXtermSession.testUtils'

import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as tauri from '../../lib/tauri'
import { type PtyParkReason, useTerminalsStore } from '../../stores/terminalsStore'
import { useXtermSession } from './useXtermSession'
import { pane, params } from './useXtermSession.testUtils'

function parkPty(ptyId: string, reason?: PtyParkReason): void {
  useTerminalsStore.getState().registerPty(ptyId)
  useTerminalsStore.getState().markSuspended(ptyId, reason)
}

describe('a parked pane', () => {
  beforeEach(() => {
    vi.mocked(tauri.spawnPty).mockClear()
    useTerminalsStore.getState().reset()
  })

  it('stays parked when its view mounts again after idle suspend', async () => {
    parkPty('pty-0', 'idle')
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    expect(tauri.spawnPty).not.toHaveBeenCalled()
    expect(useTerminalsStore.getState().byPtyId['pty-0']?.parked).toBe(true)
  })

  it('does not wake up when the terminal answers its replayed output', async () => {
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    useTerminalsStore.getState().markSuspended('pty-0')
    vi.mocked(tauri.writePty).mockRejectedValueOnce(new Error('no such pty'))
    const restartRequests = vi.fn()
    window.addEventListener('alethe:terminal-restart-request', restartRequests)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    pane.keyHandler?.(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }))

    await waitFor(() => expect(tauri.writePty).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    window.removeEventListener('alethe:terminal-restart-request', restartRequests)
    expect(restartRequests).not.toHaveBeenCalled()
  })

  it('keeps the idle reason when the exit event parks it again', () => {
    parkPty('pty-0', 'idle')
    useTerminalsStore.getState().markSuspended('pty-0')
    expect(useTerminalsStore.getState().byPtyId['pty-0']?.parkReason).toBe('idle')
  })

  it('still wakes on remount when parked for another reason, like an archived grid', async () => {
    parkPty('pty-0')
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(tauri.spawnPty).toHaveBeenCalledTimes(1))
  })

  it('resumes when the user asked for it', async () => {
    parkPty('pty-0', 'idle')
    const input = { ...params(), resumeParked: true }
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(tauri.spawnPty).toHaveBeenCalledTimes(1))
  })
})
