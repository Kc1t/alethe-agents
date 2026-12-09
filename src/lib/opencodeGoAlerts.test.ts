import { describe, expect, it } from 'vitest'

import {
  openCodeGoAlertLevel,
  openCodeGoWindowLabelKey,
  openCodeGoWorstWindow,
  shouldWarn,
} from './opencodeGoAlerts'
import type { OpenCodeGoUsage } from './tauri'

function usage(
  windows: Array<{ id: 'rolling' | 'weekly' | 'monthly'; percent: number; status?: string }>,
): OpenCodeGoUsage {
  return {
    status: 'ready',
    has_credential: true,
    error: null,
    rate_limited: windows.some((window) => window.status === 'rate-limited'),
    windows: windows.map((window) => ({
      id: window.id,
      status: window.status ?? 'ok',
      percent: window.percent,
      resets_at: '2026-12-09T18:00:00.000Z',
    })),
  }
}

describe('OpenCode Go allowance alerts', () => {
  it('reads the worst window, not the first one', () => {
    const reading = usage([
      { id: 'rolling', percent: 10 },
      { id: 'weekly', percent: 96 },
      { id: 'monthly', percent: 40 },
    ])
    expect(openCodeGoWorstWindow(reading)?.id).toBe('weekly')
    expect(openCodeGoAlertLevel(reading)).toBe('critical')
  })

  it('warns within each band and treats a rate-limited window as spent', () => {
    expect(openCodeGoAlertLevel(usage([{ id: 'rolling', percent: 79 }]))).toBe('none')
    expect(openCodeGoAlertLevel(usage([{ id: 'rolling', percent: 80 }]))).toBe('low')
    expect(openCodeGoAlertLevel(usage([{ id: 'rolling', percent: 95 }]))).toBe('critical')
    expect(openCodeGoAlertLevel(usage([{ id: 'weekly', percent: 100 }]))).toBe('empty')
    expect(
      openCodeGoAlertLevel(usage([{ id: 'weekly', percent: 20, status: 'rate-limited' }])),
    ).toBe('empty')
    expect(openCodeGoAlertLevel(null)).toBe('none')
  })

  it('only warns when the level gets worse', () => {
    expect(shouldWarn('none', 'low')).toBe(true)
    expect(shouldWarn('low', 'critical')).toBe(true)
    expect(shouldWarn('critical', 'empty')).toBe(true)
    expect(shouldWarn('critical', 'critical')).toBe(false)
    expect(shouldWarn('empty', 'low')).toBe(false)
  })

  it('names each window for the card and the topbar', () => {
    expect(openCodeGoWindowLabelKey('rolling')).toBe('widget.usage5h')
    expect(openCodeGoWindowLabelKey('weekly')).toBe('widget.week')
    expect(openCodeGoWindowLabelKey('monthly')).toBe('widget.month')
  })
})
