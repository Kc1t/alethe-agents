import type { SkillUsage, SkillUsageReading } from '../tauri/orchestrator'
import type { ProviderDef, ProviderUsage, QuotaWindow, Usage } from './catalog'
import { hoursUntil } from './liveUsage'
import type { UsageSource } from './state.types'

const FUTURE_TOLERANCE_MS = 5 * 60_000
const ZONELESS_STAMP = /T\d{2}(?::\d{2}){0,2}(?:\.\d+)?$/

export type SavedUsage =
  { kind: 'read'; usage: ProviderUsage; observedAt: number } | { kind: 'reset' } | { kind: 'none' }

type Catalog = Record<string, ProviderDef>
// Indexed by agent id, so a provider without a usage switch is simply absent.
type Access = Partial<Record<string, boolean>>

// The skill reads a stamp without a zone as UTC; `Date.parse` would read it as local time.
const parseStamp = (value: string): number =>
  Date.parse(ZONELESS_STAMP.test(value) ? `${value}Z` : value)

export function savedUsage(
  reading: SkillUsageReading,
  windows: QuotaWindow[],
  now: number,
): SavedUsage {
  const observedAt = parseStamp(reading.observedAt)
  if (!Number.isFinite(observedAt) || observedAt > now + FUTURE_TOLERANCE_MS)
    return { kind: 'none' }
  const usage: ProviderUsage = { reset: null, expires: null }
  let read = false
  let expired = false
  for (const window of windows) {
    usage[window.key] = null
    const saved = reading.windows[window.token]
    if (!saved || !Number.isFinite(saved.usedPercent)) continue
    const resetsAt = parseStamp(saved.resetsAt)
    if (!Number.isFinite(resetsAt)) continue
    if (resetsAt <= now) {
      expired = true
      continue
    }
    read = true
    usage[window.key] = Math.round(Math.min(100, Math.max(0, saved.usedPercent)))
    if (window.cycle) usage.reset ??= hoursUntil(resetsAt, now)
  }
  if (read) return { kind: 'read', usage, observedAt }
  return { kind: expired ? 'reset' : 'none' }
}

const isSwitchedOff = (catalog: Catalog, provider: string, access: Access): boolean =>
  access[catalog[provider]?.agent ?? provider] === false

export function skillUsageWanted(providers: string[], catalog: Catalog, access: Access): boolean {
  return providers.some((provider) => !isSwitchedOff(catalog, provider, access))
}

export function mergeUsage({
  providers,
  catalog,
  live,
  saved,
  access,
  now = Date.now(),
}: {
  providers: string[]
  catalog: Catalog
  live: Usage
  saved: SkillUsage
  access: Access
  now?: number
}): { usage: Usage; sources: Record<string, UsageSource> } {
  const usage: Usage = { ...live }
  const sources: Record<string, UsageSource> = {}
  for (const provider of providers) {
    const windows = catalog[provider]?.windows ?? []
    if (windows.some((window) => typeof live[provider]?.[window.key] === 'number')) {
      sources[provider] = { from: 'app' }
      continue
    }
    if (isSwitchedOff(catalog, provider, access)) {
      sources[provider] = { from: 'none', reason: 'off' }
      continue
    }
    const reading = saved.providers[provider]
    if (!reading) continue
    const converted = savedUsage(reading, windows, now)
    if (converted.kind === 'read') {
      usage[provider] = converted.usage
      sources[provider] = { from: 'skill', observedAt: converted.observedAt }
    } else if (converted.kind === 'reset') {
      sources[provider] = { from: 'none', reason: 'reset' }
    }
  }
  return { usage, sources }
}
