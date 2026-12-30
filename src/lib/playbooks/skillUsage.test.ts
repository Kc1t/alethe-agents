import { describe, expect, it } from 'vitest'

import { BUILT_IN_PROVIDERS } from './catalog'
import { mergeUsage, savedUsage, skillUsageWanted } from './skillUsage'

const NOW = Date.parse('2026-12-30T12:00:00Z')
const HOUR = 3_600_000
const at = (hours: number) => new Date(NOW + hours * HOUR).toISOString()

const WINDOWS = BUILT_IN_PROVIDERS.claude.windows

const reading = (windows: Record<string, unknown>, observedAt = at(-2)) => ({
  observedAt,
  windows: windows as Record<string, { usedPercent: number; resetsAt: string }>,
})

const ACCESS = {
  claude: true,
  codex: true,
  antigravity: true,
  kimi: true,
  opencode: true,
  openrouter: true,
}

describe('savedUsage', () => {
  it('converts a saved reading to the app keys and ignores unlisted windows', () => {
    const saved = reading({
      '5h': { usedPercent: 4.4, resetsAt: at(2) },
      week: { usedPercent: 33.5, resetsAt: at(47.5) },
      '3p-5h': { usedPercent: 99, resetsAt: at(2) },
    })

    expect(savedUsage(saved, WINDOWS, NOW)).toEqual({
      kind: 'read',
      observedAt: NOW - 2 * HOUR,
      usage: { short: 4, week: 34, opus: null, reset: 48, expires: null },
    })
  })

  it('reads a stamp without a time zone as UTC, as the skill does', () => {
    const saved = reading(
      { week: { usedPercent: 1, resetsAt: '2026-12-30T15:00:00.123456' } },
      '2026-12-30T11:00:00',
    )

    expect(savedUsage(saved, WINDOWS, NOW)).toMatchObject({
      observedAt: NOW - HOUR,
      usage: { reset: 4 },
    })
  })

  it('leaves a window past its reset unknown instead of zero', () => {
    const saved = reading({
      '5h': { usedPercent: 90, resetsAt: at(-1) },
      week: { usedPercent: 140, resetsAt: at(1) },
      opus: { usedPercent: -3, resetsAt: at(1) },
    })

    expect(savedUsage(saved, WINDOWS, NOW)).toMatchObject({
      usage: { short: null, week: 100, opus: 0, reset: 1 },
    })
  })

  it('says the reading reset when every window is past its reset', () => {
    const saved = reading({ week: { usedPercent: 90, resetsAt: at(0) } })

    expect(savedUsage(saved, WINDOWS, NOW)).toEqual({ kind: 'reset' })
  })

  it('discards invalid values and a reading observed in the future', () => {
    const valid = { usedPercent: 1, resetsAt: at(1) }
    const none = { kind: 'none' }

    expect(savedUsage(reading({ week: valid }, at(0.1)), WINDOWS, NOW)).toEqual(none)
    expect(savedUsage(reading({ week: valid }, 'yesterday'), WINDOWS, NOW)).toEqual(none)
    expect(
      savedUsage(
        reading({
          '5h': { usedPercent: Number.NaN, resetsAt: at(1) },
          week: { usedPercent: 1, resetsAt: 'soon' },
        }),
        WINDOWS,
        NOW,
      ),
    ).toEqual(none)
    expect(savedUsage(reading({ week: valid }, at(0.05)), WINDOWS, NOW).kind).toBe('read')
  })
})

describe('mergeUsage', () => {
  const saved = {
    providers: {
      claude: reading({ week: { usedPercent: 50, resetsAt: at(5) } }),
      agy: reading({ week: { usedPercent: 7, resetsAt: at(5) } }),
      copilot: reading({ premium: { usedPercent: 12, resetsAt: at(5) } }),
    },
  }
  const merge = (input: Partial<Parameters<typeof mergeUsage>[0]>) =>
    mergeUsage({
      providers: ['claude', 'agy', 'copilot'],
      catalog: BUILT_IN_PROVIDERS,
      live: {},
      saved,
      access: ACCESS,
      now: NOW,
      ...input,
    })

  it('prefers the reading of the app when it has any value', () => {
    const merged = merge({ live: { claude: { short: 0, week: null, reset: null } } })

    expect(merged.usage.claude).toEqual({ short: 0, week: null, reset: null })
    expect(merged.sources.claude).toEqual({ from: 'app' })
  })

  it('falls back to the saved reading when the app has no value', () => {
    const merged = merge({ live: { claude: { short: null, week: null, reset: 3 } } })

    expect(merged.usage.claude).toMatchObject({ week: 50 })
    expect(merged.sources.claude).toEqual({ from: 'skill', observedAt: NOW - 2 * HOUR })
    expect(merged.usage.copilot).toMatchObject({ premium: 12 })
  })

  it('does not use the saved reading of a provider whose usage reading is off', () => {
    const merged = merge({ access: { ...ACCESS, claude: false, antigravity: false } })

    expect(merged.usage.claude).toBeUndefined()
    expect(merged.usage.agy).toBeUndefined()
    expect(merged.sources.agy).toEqual({ from: 'none', reason: 'off' })
    expect(merged.sources.copilot).toMatchObject({ from: 'skill' })
  })

  it('keeps the reset reason when nothing else was read', () => {
    const merged = merge({
      saved: {
        providers: { claude: reading({ week: { usedPercent: 50, resetsAt: at(-1) } }) },
      },
    })

    expect(merged.usage.claude).toBeUndefined()
    expect(merged.sources).toEqual({ claude: { from: 'none', reason: 'reset' } })
  })

  it('wants the saved file only when some provider could use it', () => {
    const off = { ...ACCESS, claude: false, antigravity: false }

    expect(skillUsageWanted(['claude', 'agy'], BUILT_IN_PROVIDERS, off)).toBe(false)
    expect(skillUsageWanted(['claude', 'copilot'], BUILT_IN_PROVIDERS, off)).toBe(true)
  })
})
