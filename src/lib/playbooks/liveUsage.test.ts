import { describe, expect, it } from 'vitest'

import type { OpenCodeUsage } from '../tauri/usage'
import { codexLiveUsage, openCodeLiveUsage, readLiveUsage } from './liveUsage'
import {
  applyLiveUsage,
  context,
  createPlaybooksState,
  hasReading,
  mainLoad,
  presetUsage,
  spareOf,
  usageKey,
  windowsOf,
} from './state'

const NOW = Date.parse('2026-12-25T20:00:00Z')

const READY: OpenCodeUsage = {
  status: 'ready',
  workspace: 'Personal',
  windows: [
    { label: 'rolling', used_percent: 58.6, limited: false, resets_at: '2026-12-25T23:00:00Z' },
    { label: 'weekly', used_percent: 67, limited: false, resets_at: '2026-12-28T00:00:00Z' },
    { label: 'monthly', used_percent: 68, limited: false, resets_at: '2026-12-26T19:00:00Z' },
  ],
}

const failed = (status: OpenCodeUsage['status']): OpenCodeUsage => ({
  status,
  workspace: null,
  windows: [],
})

const PLAYBOOKS = `version: 1
providers: [claude, opencode]
playbooks:
  solo:
    phases:
      - { id: build, role: writer, tier: cheap }
`

describe('OpenCode live usage', () => {
  it('maps the Go limits to the 5-hour, weekly and monthly windows', () => {
    expect(openCodeLiveUsage(READY, NOW)).toEqual({
      short: 59,
      week: 67,
      month: 68,
      reset: 52,
      expires: null,
    })
  })

  it('shows a limited window as full', () => {
    const windows = READY.windows.map((window) => ({ ...window, limited: true }))
    expect(openCodeLiveUsage({ ...READY, windows }, NOW)).toMatchObject({ short: 100, week: 100 })
  })

  it('uses the monthly reset when the weekly window is missing', () => {
    const windows = READY.windows.filter((window) => window.label !== 'weekly')
    expect(openCodeLiveUsage({ ...READY, windows }, NOW)).toMatchObject({ week: null, reset: 23 })
  })

  it.each(['no_auth', 'no_go', 'not_installed', 'unavailable'] as const)(
    'leaves OpenCode out when the reading is %s',
    async (status) => {
      expect(openCodeLiveUsage(failed(status), NOW)).toBeNull()
      expect(await readLiveUsage({ opencode: async () => failed(status) })).toEqual({})
    },
  )

  it('is not read while its usage access is off', async () => {
    expect(await readLiveUsage({})).toEqual({})
  })

  it('reaches the editor with its three windows and conditions', async () => {
    const state = createPlaybooksState(PLAYBOOKS)
    applyLiveUsage(state, await readLiveUsage({ opencode: async () => READY }))
    expect(state.usage.opencode).toMatchObject({ short: 59, week: 67, month: 68 })
    expect(windowsOf(state, 'opencode').map((window) => window.token)).toEqual([
      '5h',
      'week',
      'credits',
    ])
    expect(mainLoad(state, 'opencode')).toBe(68)
  })
})

describe('codexLiveUsage', () => {
  it('has no 5-hour reading when the plan has no such window', () => {
    const usage = {
      primary: { used_percent: 0, window_minutes: 0, resets_at_ms: 0 },
      secondary: { used_percent: 12, window_minutes: 10080, resets_at_ms: 0 },
      plan: 'prolite',
      rate_limited: false,
      reset_credits: 0,
    }
    expect(codexLiveUsage(usage)).toMatchObject({ short: null, week: 12 })
  })
})

describe('provider without a reading', () => {
  it('has no numbers for a provider without a live reading', () => {
    const state = createPlaybooksState(PLAYBOOKS)
    expect(usageKey(state)).toBe('now')
    expect(state.providers.some((id) => hasReading(state, id))).toBe(false)

    state.quota.planEnds = { claude: '2026-12-29' }
    const today = new Date(2026, 11, 27)
    state.usage = presetUsage(state, 'now', today)
    expect(state.usage.claude.expires).toBe(2)
    expect(spareOf(state, 'claude')).toBeNull()
    expect(context(state)).toMatchObject({ low: [], spare: [] })

    state.usage.claude.week = 30
    expect(spareOf(state, 'claude')).toMatchObject({ left: 70, reason: 'plan' })
  })
})
