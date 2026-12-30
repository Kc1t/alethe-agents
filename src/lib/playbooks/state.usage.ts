import {
  PLENTY,
  type QuotaWindow,
  SIMULATED_USAGE,
  TASKS,
  TIER_NAMES,
  type Usage,
  type UsagePresetId,
} from './catalog'
import {
  type Context,
  type PlaybooksState,
  type Profile,
  type QuotaRule,
  type Spare,
  type Tiers,
  type UsageSource,
} from './state.types'

function applyPlanEnds(s: PlaybooksState, usage: Usage, today: Date): void {
  Object.entries(s.quota.planEnds ?? {}).forEach(([provider, date]) => {
    if (usage[provider]) usage[provider].expires = daysUntil(String(date), today)
  })
}

export const profileNow = (s: PlaybooksState): Profile => s.profiles[s.profile] ?? {}

export const quotaNow = (s: PlaybooksState): QuotaRule => ({
  ...s.quota,
  ...(profileNow(s).quota ?? {}),
})

export const bothCriticalNow = (s: PlaybooksState) =>
  s.simBothCritical ?? quotaNow(s).onBothCritical

export function activeOrder(s: PlaybooksState): string[] {
  const order = (profileNow(s).order ?? s.providers).filter((id) => s.providers.includes(id))
  return [...order, ...s.providers.filter((id) => !order.includes(id))]
}

export function tiersNow(s: PlaybooksState): Tiers {
  const out: Tiers = {}
  TIER_NAMES.forEach((tier) => {
    out[tier] = { ...(s.tiers[tier] ?? {}), ...(profileNow(s).tiers?.[tier] ?? {}) }
  })
  return out
}

export const routedVia = (s: PlaybooksState, provider: string) =>
  Object.entries(s.routes).find(([, route]) => (route.carries ?? []).includes(provider))?.[0] ??
  null

export const windowsOf = (s: PlaybooksState, provider: string): QuotaWindow[] =>
  s.catalog[provider]?.windows ?? []

export const windowByToken = (s: PlaybooksState, provider: string, token: string) =>
  windowsOf(s, provider).find((w) => w.token === token || w.aliases?.includes(token)) ?? null

export const longWindow = (s: PlaybooksState, provider: string) => {
  const cycles = windowsOf(s, provider).filter((w) => w.cycle)
  return cycles.find((w) => windowRead(s, provider, w.key)) ?? cycles[0] ?? null
}

export const usageOf = (s: PlaybooksState, provider: string, key: string) =>
  s.usage[provider]?.[key] ?? 0

export const windowRead = (s: PlaybooksState, provider: string, key: string): boolean =>
  typeof s.usage[provider]?.[key] === 'number'

export const hasReading = (s: PlaybooksState, provider: string): boolean =>
  windowsOf(s, provider).some((w) => windowRead(s, provider, w.key))

export const hasMainReading = (s: PlaybooksState, provider: string): boolean =>
  windowsOf(s, provider).some((w) => w.main && windowRead(s, provider, w.key))

export const resetOf = (s: PlaybooksState, provider: string) => s.usage[provider]?.reset ?? null
export const expiresOf = (s: PlaybooksState, provider: string) => s.usage[provider]?.expires ?? null

export const mainLoad = (s: PlaybooksState, provider: string) =>
  Math.max(
    0,
    ...windowsOf(s, provider)
      .filter((w) => w.main)
      .map((w) => usageOf(s, provider, w.key)),
  )

export const lowProviders = (s: PlaybooksState) =>
  s.providers.filter((p) => mainLoad(s, p) >= quotaNow(s).criticalThreshold)

export function spareOf(s: PlaybooksState, provider: string): Spare | null {
  const long = longWindow(s, provider)
  if (!long || !windowRead(s, provider, long.key)) return null
  const q = quotaNow(s)
  const left = 100 - usageOf(s, provider, long.key)
  if (lowProviders(s).includes(provider) || left < q.spareMinLeft) return null
  const reset = resetOf(s, provider)
  const ends = expiresOf(s, provider)
  if (ends !== null && (reset === null || ends * 24 < reset))
    return { provider, left, hours: ends * 24, cycle: long, reason: 'plan', days: ends, reset }
  if (reset !== null && reset <= q.spareWithinHours)
    return { provider, left, hours: reset, cycle: long, reason: 'reset' }
  return null
}

export const spareProviders = (s: PlaybooksState) =>
  s.providers
    .map((provider) => spareOf(s, provider))
    .filter((spare): spare is Spare => spare !== null)
    .sort((a, b) => a.hours - b.hours)
    .map((spare) => spare.provider)

export function daysUntil(date: string, today = new Date()): number | null {
  const start = new Date(today)
  start.setHours(0, 0, 0, 0)
  const days = Math.round((new Date(`${date}T00:00:00`).getTime() - start.getTime()) / 86400000)
  return Number.isFinite(days) && days > 0 ? days : null
}

export function usagePresetIds(s: PlaybooksState): UsagePresetId[] {
  const simulated = (Object.keys(SIMULATED_USAGE) as Array<keyof typeof SIMULATED_USAGE>).filter(
    (key) => {
      const patch = SIMULATED_USAGE[key]
      return patch === 'all' || Object.keys(patch).every((id) => s.providers.includes(id))
    },
  )
  return ['now', ...simulated]
}

export function presetUsage(s: PlaybooksState, key: UsagePresetId, today = new Date()): Usage {
  const usage: Usage = {}
  if (key === 'now') {
    s.providers.forEach((id) => {
      usage[id] = { reset: null, expires: null, ...(s.liveUsage[id] ?? {}) }
    })
    applyPlanEnds(s, usage, today)
    return usage
  }
  const patch = SIMULATED_USAGE[key]
  s.providers.forEach((id, n) => {
    usage[id] = { ...(PLENTY[id] ?? { reset: null, expires: null }) }
    if (patch === 'all')
      windowsOf(s, id)
        .filter((w) => w.main)
        .forEach((w, i) => {
          usage[id][w.key] = 91 + ((n + i * 2) % 7)
        })
    else Object.assign(usage[id], patch[id] ?? {})
  })
  return usage
}

export function usageKey(s: PlaybooksState): UsagePresetId | 'custom' {
  const current = JSON.stringify(s.usage)
  return (
    usagePresetIds(s).find((key) => JSON.stringify(presetUsage(s, key)) === current) ?? 'custom'
  )
}

export function applyLiveUsage(
  s: PlaybooksState,
  live: Usage,
  today = new Date(),
  sources: Record<string, UsageSource> = {},
) {
  const key = usageKey(s)
  const before = presetUsage(s, 'now', today)
  s.liveUsage = live
  s.usageSource = sources
  if (key !== 'now' && key !== 'custom') return
  const fresh = presetUsage(s, 'now', today)
  for (const id of s.providers) {
    if (key === 'now' || JSON.stringify(s.usage[id]) === JSON.stringify(before[id]))
      s.usage[id] = fresh[id]
  }
}

/** Where the numbers on screen came from, or null when a scenario or a slider replaced them. */
export function shownUsageSource(s: PlaybooksState, provider: string): UsageSource | null {
  const key = usageKey(s)
  if (key !== 'now' && key !== 'custom') return null
  const untouched = ['reset', ...windowsOf(s, provider).map((w) => w.key)].every(
    (key) => (s.usage[provider]?.[key] ?? null) === (s.liveUsage[provider]?.[key] ?? null),
  )
  return untouched ? (s.usageSource[provider] ?? null) : null
}

export function context(s: PlaybooksState): Context {
  return {
    all: s.task === 'all',
    task: TASKS[s.task],
    low: lowProviders(s),
    spare: spareProviders(s),
    failed: s.checks !== 'pass',
    failedTwice: s.checks === 'twice',
    budgetLow: s.budget === 'low',
    spent: s.spent,
  }
}
