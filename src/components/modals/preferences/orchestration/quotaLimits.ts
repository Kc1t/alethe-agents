import type { MessageKey } from '../../../../lib/i18n/messages/en'
import type { RoutingPresetId, RoutingSettings } from '../../../../lib/types'

export const ROUTING_PRESET_LABEL: Record<RoutingPresetId, MessageKey> = {
  economy: 'prefs.routingPresetEconomy',
  balanced: 'prefs.routingPresetBalanced',
  performance: 'prefs.routingPresetPerformance',
  custom: 'prefs.routingPresetCustom',
}

export const BOTH_CRITICAL: readonly RoutingSettings['onBothCritical'][] = [
  'ask',
  'run-cheapest',
  'block',
]

export const BOTH_CRITICAL_LABEL: Record<RoutingSettings['onBothCritical'], MessageKey> = {
  ask: 'prefs.routingOnBothCriticalAsk',
  'run-cheapest': 'prefs.routingOnBothCriticalRunCheapest',
  block: 'prefs.routingOnBothCriticalBlock',
}

export const CRITICAL_THRESHOLD_RANGE = { min: 10, max: 99 } as const

// A whole percent within [min, max], or undefined when the input is empty or out of range
export function percentFrom(raw: string, min: number, max: number): number | undefined {
  if (raw.trim() === '') return undefined
  const value = Number(raw)
  return Number.isInteger(value) && value >= min && value <= max ? value : undefined
}
