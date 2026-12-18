import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { notifyPlaybooksChanged } from '../lib/playbooks/changes'
import { orchestratorPlaybooks, orchestratorSetPlaybooks } from '../lib/tauri'
import { PLAYBOOKS_RECHECK_MS, usePlaybooksSync } from './usePlaybooksSync'

vi.mock('../lib/tauri', () => ({
  orchestratorPlaybooks: vi.fn(),
  orchestratorSetPlaybooks: vi.fn(async () => undefined),
}))

const read = vi.mocked(orchestratorPlaybooks)
const pushed = vi.mocked(orchestratorSetPlaybooks)

const DIRECT = 'version: 1\nplaybooks:\n  direct:\n    phases:\n      - { id: do, who: lead }\n'
const CASCADE = DIRECT.replace('direct', 'cascade')
const file = (text: string) => ({ text, path: 'C:/Alethe/alethe-playbooks.yaml', custom: true })

beforeEach(() => {
  read.mockReset()
  pushed.mockClear()
  read.mockResolvedValue(file(DIRECT))
})

describe('usePlaybooksSync', () => {
  it('hands the parsed playbooks to the orchestrator on mount', async () => {
    renderHook(() => usePlaybooksSync())

    await waitFor(() => expect(pushed).toHaveBeenCalledTimes(1))
    expect(pushed.mock.calls[0][0]).toEqual({
      version: 1,
      playbooks: { direct: { phases: [{ id: 'do', who: 'lead' }] } },
    })
  })

  it('pushes null and logs when the file does not parse', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    read.mockResolvedValue(file('playbooks: [unclosed\n'))
    renderHook(() => usePlaybooksSync())

    await waitFor(() => expect(pushed).toHaveBeenCalledWith(null))
    expect(warn).toHaveBeenCalledWith(
      '[playbooks] the playbooks file does not parse:',
      expect.anything(),
    )
    warn.mockRestore()
  })

  it('pushes again after the editor saves or resets, and when the window gets focus', async () => {
    renderHook(() => usePlaybooksSync())
    await waitFor(() => expect(pushed).toHaveBeenCalledTimes(1))

    read.mockResolvedValue(file(CASCADE))
    act(() => notifyPlaybooksChanged())
    await waitFor(() => expect(pushed).toHaveBeenCalledTimes(2))
    expect(pushed.mock.calls[1][0]).toMatchObject({ playbooks: { cascade: {} } })

    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(pushed).toHaveBeenCalledTimes(3))
  })

  it('re-reads the file every 30 seconds and pushes only when its text changed', async () => {
    vi.useFakeTimers()
    try {
      renderHook(() => usePlaybooksSync())
      await vi.waitFor(() => expect(pushed).toHaveBeenCalledTimes(1))

      await act(() => vi.advanceTimersByTimeAsync(PLAYBOOKS_RECHECK_MS))
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
      expect(pushed).toHaveBeenCalledTimes(1)

      read.mockResolvedValue(file(CASCADE))
      await act(() => vi.advanceTimersByTimeAsync(PLAYBOOKS_RECHECK_MS))
      await vi.waitFor(() => expect(pushed).toHaveBeenCalledTimes(2))
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops listening once unmounted', async () => {
    const { unmount } = renderHook(() => usePlaybooksSync())
    await waitFor(() => expect(pushed).toHaveBeenCalledTimes(1))

    unmount()
    notifyPlaybooksChanged()
    window.dispatchEvent(new Event('focus'))
    await Promise.resolve()
    expect(read).toHaveBeenCalledTimes(1)
  })
})
