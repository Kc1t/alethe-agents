import { beforeEach, describe, expect, it } from 'vitest'

import type { CrashReport } from '../tauri'
import { claimCrashResumeOffer } from './offerOnce'

function crashReport(startedAtMs: number): CrashReport {
  return {
    session: {
      started_at_ms: startedAtMs,
      clean_exit: false,
      app_version: '1.0.0',
      last_heartbeat_ms: startedAtMs + 60_000,
      total_mb: 512,
      ptys_mb: 256,
      webview_mb: 128,
      process_count: 4,
      job_guard_active: true,
    },
    orphans_reaped: 0,
  }
}

beforeEach(() => {
  sessionStorage.clear()
})

describe('crash resume offer', () => {
  it('offers once per crash, so a reload of the same process does not offer again', () => {
    const report = crashReport(1_000)
    expect(claimCrashResumeOffer(report)).toBe(true)
    expect(claimCrashResumeOffer(report)).toBe(false)
    expect(claimCrashResumeOffer(crashReport(1_000))).toBe(false)
  })

  it('offers again for a different crash', () => {
    expect(claimCrashResumeOffer(crashReport(1_000))).toBe(true)
    expect(claimCrashResumeOffer(crashReport(2_000))).toBe(true)
  })
})
