import {
  type ClaudeUsage,
  type CodexUsage,
  type CodexUsageWindow,
  hasCodexWindow,
  type OpenCodeUsage,
} from '../tauri/usage'
import type { ProviderUsage, Usage } from './catalog'

export function hoursUntil(at: number, now: number): number | null {
  return Number.isFinite(at) && at > now ? Math.max(1, Math.ceil((at - now) / 3_600_000)) : null
}

export function claudeLiveUsage(usage: ClaudeUsage, now = Date.now()): ProviderUsage {
  return {
    short: Math.round(usage.five_hour.utilization),
    week: Math.round(usage.seven_day.utilization),
    opus: Math.round(usage.seven_day_opus.utilization),
    reset: hoursUntil(Date.parse(usage.seven_day.resets_at), now),
    expires: null,
  }
}

export function codexLiveUsage(usage: CodexUsage, now = Date.now()): ProviderUsage {
  const percent = (window: CodexUsageWindow) =>
    hasCodexWindow(window) ? Math.round(window.used_percent) : null
  return {
    short: percent(usage.primary),
    week: percent(usage.secondary),
    reset: usage.secondary.resets_at_ms > 0 ? hoursUntil(usage.secondary.resets_at_ms, now) : null,
    expires: null,
  }
}

export function openCodeLiveUsage(usage: OpenCodeUsage, now = Date.now()): ProviderUsage | null {
  if (usage.status !== 'ready' || !usage.windows.length) return null
  const find = (label: string) => usage.windows.find((window) => window.label === label)
  const percent = (label: string) => {
    const window = find(label)
    if (!window) return null
    return window.limited ? 100 : Math.round(window.used_percent)
  }
  const cycle = find('weekly') ?? find('monthly')
  return {
    short: percent('rolling'),
    week: percent('weekly'),
    month: percent('monthly'),
    reset: cycle ? hoursUntil(Date.parse(cycle.resets_at), now) : null,
    expires: null,
  }
}

export async function readLiveUsage(readers: {
  claude?: () => Promise<ClaudeUsage>
  codex?: () => Promise<CodexUsage>
  opencode?: () => Promise<OpenCodeUsage>
}): Promise<Usage> {
  const [claude, codex, opencode] = await Promise.allSettled([
    readers.claude?.() ?? Promise.reject(new Error('off')),
    readers.codex?.() ?? Promise.reject(new Error('off')),
    readers.opencode?.() ?? Promise.reject(new Error('off')),
  ])
  const live: Usage = {}
  if (claude.status === 'fulfilled') live.claude = claudeLiveUsage(claude.value)
  if (codex.status === 'fulfilled') live.codex = codexLiveUsage(codex.value)
  if (opencode.status === 'fulfilled') {
    const reading = openCodeLiveUsage(opencode.value)
    if (reading) live.opencode = reading
  }
  return live
}
