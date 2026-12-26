import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { type CrashReport, getLastCrashReport } from '../lib/tauri'
import { useCrashResumeStore } from '../stores/crashResumeStore'
import { useUiStore } from '../stores/uiStore'
import { useCrashRecovery } from './useCrashRecovery'

vi.mock('../lib/tauri', () => ({ getLastCrashReport: vi.fn() }))

const REPORT: CrashReport = {
  session: {
    started_at_ms: 1_000,
    clean_exit: false,
    app_version: '1.0.0',
    last_heartbeat_ms: 61_000,
    total_mb: 512,
    ptys_mb: 256,
    webview_mb: 128,
    process_count: 4,
    job_guard_active: true,
  },
  orphans_reaped: 0,
}

const offer = vi.fn()

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  offer.mockReset()
  vi.mocked(getLastCrashReport).mockReset()
  useCrashResumeStore.setState({ offer })
  useUiStore.setState({ openModal: null, toasts: [], notifications: [] })
  vi.mocked(getLastCrashReport).mockResolvedValue(REPORT)
})

describe('useCrashRecovery', () => {
  it('offers the resume once per crash, not again when the webview reloads', async () => {
    const first = renderHook(() => useCrashRecovery(true))
    await waitFor(() => expect(offer).toHaveBeenCalledTimes(1))
    first.unmount()

    const reloaded = renderHook(() => useCrashRecovery(true))
    await waitFor(() => expect(getLastCrashReport).toHaveBeenCalledTimes(2))
    await Promise.resolve()
    expect(offer).toHaveBeenCalledTimes(1)
    reloaded.unmount()
  })

  it('offers nothing after a clean exit', async () => {
    vi.mocked(getLastCrashReport).mockResolvedValue(null)
    const { unmount } = renderHook(() => useCrashRecovery(true))
    await waitFor(() => expect(getLastCrashReport).toHaveBeenCalled())
    expect(offer).not.toHaveBeenCalled()
    unmount()
  })
})
