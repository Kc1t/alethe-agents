import type { MessageKey, TFunction } from '../../../../lib/i18n'

export const ROUTING_NAMES: Record<string, [MessageKey, MessageKey]> = {
  economy: ['prefs.routingPresetEconomy', 'prefs.routingPresetEconomyDesc'],
  balanced: ['prefs.routingPresetBalanced', 'prefs.routingPresetBalancedDesc'],
  performance: ['prefs.routingPresetPerformance', 'prefs.routingPresetPerformanceDesc'],
  custom: ['prefs.routingPresetCustom', 'prefs.routingPresetCustomDesc'],
}

export function routingName(t: TFunction, key: string) {
  return ROUTING_NAMES[key] ? t(ROUTING_NAMES[key][0]) : key
}

const TASK_KEYS: Record<string, MessageKey> = {
  all: 'playbooks.task.all',
  narrow: 'playbooks.task.narrow',
  research: 'playbooks.task.research',
  light: 'playbooks.task.light',
  code: 'playbooks.task.code',
  deep: 'playbooks.task.deep',
  review: 'playbooks.task.review',
}

export const CHECK_KEYS: Record<string, MessageKey> = {
  pass: 'playbooks.checks.pass',
  fail: 'playbooks.checks.fail',
  twice: 'playbooks.checks.twice',
}

export const taskLabel = (t: TFunction, task: string) => t(TASK_KEYS[task])
