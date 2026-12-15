import { RUNNERS, TIER_NAMES } from './catalog'
import { isMap } from './state'

export type InvalidCode =
  | 'mapping'
  | 'unknownField'
  | 'stringList'
  | 'safeName'
  | 'notProvider'
  | 'oneOf'
  | 'intRange'
  | 'version'
  | 'providersUnique'
  | 'providerId'
  | 'profileMissing'
  | 'orderIds'
  | 'nonEmpty'
  | 'list'
  | 'phaseId'
  | 'duplicateId'
  | 'bool'
  | 'phaseProvider'
  | 'pickPlaybook'

export type Invalid = { path: string; code: InvalidCode; choices?: string; max?: number }

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const SAFE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/
const PROVIDER_PATTERN = /^[a-z][a-z0-9-]{0,31}$/
const MAX_WORKERS = 16
const VERSION = 1

const TOP_FIELDS = [
  'version',
  'goal',
  'setup',
  'principles',
  'providers',
  'models',
  'adapters',
  'routes',
  'tiers',
  'quota',
  'budget',
  'profile',
  'profiles',
  'pickOrder',
  'playbooks',
  'routing',
  'sources',
  'passive',
]
const PHASE_FIELDS = [
  'id',
  'role',
  'who',
  'tier',
  'provider',
  'model',
  'effort',
  'readOnly',
  'workers',
  'isolate',
  'runner',
  'does',
  'returns',
  'limit',
  'gate',
  'if',
  'with',
  'after',
  'then',
  'rules',
]
const PLAYBOOK_FIELDS = [
  'name',
  'goal',
  'pickWhen',
  'saves',
  'avoidWhen',
  'source',
  'next',
  'phases',
]
const PROFILE_FIELDS = ['name', 'summary', 'order', 'quota', 'tiers']
const QUOTA_FIELDS = [
  'criticalThreshold',
  'stopAt',
  'whenLow',
  'onBothCritical',
  'whenSpare',
  'spareWithinHours',
  'spareMinLeft',
  'planEnds',
]
const TIERS: readonly string[] = TIER_NAMES
const PHASE_ENUMS: Record<string, readonly string[]> = {
  who: ['lead', 'worker'],
  tier: TIERS,
  runner: RUNNERS,
  then: ['next', 'recheck', 'done'],
}
const QUOTA_ENUMS: Record<string, readonly string[]> = {
  whenLow: ['switch-provider', 'keep'],
  onBothCritical: ['ask', 'run-cheapest', 'block'],
  whenSpare: ['spend-strong', 'prefer', 'ignore'],
}
const QUOTA_RANGES: Array<[string, number]> = [
  ['criticalThreshold', 100],
  ['stopAt', 100],
  ['spareWithinHours', 168],
  ['spareMinLeft', 100],
]
const BUDGET_WHEN_LOW = ['finish-and-report', 'downgrade-tier', 'stop']

export const isSafeName = (value: unknown): value is string =>
  typeof value === 'string' && SAFE_NAME_PATTERN.test(value)

const isInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value)

const has = (obj: Record<string, unknown>, key: string) =>
  Object.prototype.hasOwnProperty.call(obj, key)

export function playbooksProblems(data: unknown): Invalid[] {
  const errors: Invalid[] = []
  const problem = (path: string, code: InvalidCode, extra: Partial<Invalid> = {}) =>
    errors.push({ path, code, ...extra })

  const mapping = (
    value: unknown,
    path: string,
    allowed?: readonly string[],
  ): value is Record<string, unknown> => {
    if (!isMap(value)) {
      problem(path, 'mapping')
      return false
    }
    if (allowed)
      Object.keys(value).forEach((field) => {
        if (!allowed.includes(field)) problem(`${path}.${field}`, 'unknownField')
      })
    return true
  }
  const strings = (value: unknown, path: string): value is string[] => {
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !item)) {
      problem(path, 'stringList')
      return false
    }
    return true
  }
  const named = (value: unknown, path: string) => {
    if (!isSafeName(value)) problem(path, 'safeName')
  }
  const oneOf = (value: unknown, choices: readonly string[], path: string) => {
    if (typeof value !== 'string' || !choices.includes(value))
      problem(path, 'oneOf', { choices: choices.join(', ') })
  }

  let providers: string[] = []
  const tiers = (value: unknown, path: string) => {
    if (!mapping(value, path, TIERS)) return
    Object.entries(value).forEach(([tier, entries]) => {
      const where = `${path}.${tier}`
      if (!mapping(entries, where)) return
      Object.entries(entries).forEach(([provider, spec]) => {
        const label = `${where}.${provider}`
        if (!providers.includes(provider)) problem(label, 'notProvider')
        if (mapping(spec, label, ['model', 'effort']))
          Object.entries(spec).forEach(([field, entry]) => named(entry, `${label}.${field}`))
      })
    })
  }
  const quota = (value: unknown, path: string) => {
    if (!mapping(value, path, QUOTA_FIELDS)) return
    Object.entries(QUOTA_ENUMS).forEach(([field, choices]) => {
      if (has(value, field)) oneOf(value[field], choices, `${path}.${field}`)
    })
    QUOTA_RANGES.forEach(([field, max]) => {
      if (!has(value, field)) return
      const number = value[field]
      if (!isInt(number) || number < 1 || number > max)
        problem(`${path}.${field}`, 'intRange', { max })
    })
    if (has(value, 'planEnds')) mapping(value.planEnds, `${path}.planEnds`)
  }

  if (!mapping(data, 'playbooks', TOP_FIELDS)) return errors
  if (data.version !== VERSION) problem('version', 'version')
  if (!strings(data.providers, 'providers')) providers = []
  else {
    providers = data.providers
    if (!providers.length || new Set(providers).size !== providers.length)
      problem('providers', 'providersUnique')
  }
  providers.forEach((provider) => {
    if (!PROVIDER_PATTERN.test(provider)) problem(`providers.${provider}`, 'providerId')
  })
  tiers(data.tiers, 'tiers')
  ;['principles', 'sources'].forEach((field) => {
    if (has(data, field)) strings(data[field], field)
  })
  ;['setup', 'models', 'adapters', 'routes', 'routing', 'passive'].forEach((field) => {
    if (has(data, field)) mapping(data[field], field)
  })
  if (has(data, 'quota')) quota(data.quota, 'quota')
  if (has(data, 'budget') && mapping(data.budget, 'budget', ['warnAt', 'whenLow'])) {
    const budget = data.budget
    if (
      has(budget, 'warnAt') &&
      (!isInt(budget.warnAt) || budget.warnAt < 1 || budget.warnAt > 100)
    )
      problem('budget.warnAt', 'intRange', { max: 100 })
    if (has(budget, 'whenLow')) oneOf(budget.whenLow, BUDGET_WHEN_LOW, 'budget.whenLow')
  }
  const profiles = has(data, 'profiles') ? data.profiles : {}
  if (mapping(profiles, 'profiles')) {
    if (typeof data.profile !== 'string' || !has(profiles, data.profile))
      problem('profile', 'profileMissing')
    Object.entries(profiles).forEach(([key, value]) => {
      const label = `profiles.${key}`
      if (!mapping(value, label, PROFILE_FIELDS)) return
      if (has(value, 'tiers')) tiers(value.tiers, `${label}.tiers`)
      if (has(value, 'quota')) quota(value.quota, `${label}.quota`)
      if (has(value, 'order') && strings(value.order, `${label}.order`)) {
        const order = value.order
        if (new Set(order).size !== order.length || order.some((id) => !providers.includes(id)))
          problem(`${label}.order`, 'orderIds')
      }
    })
  }
  const books = data.playbooks
  if (mapping(books, 'playbooks')) {
    Object.entries(books).forEach(([bookId, book]) => {
      const label = `playbooks.${bookId}`
      if (!mapping(book, label, PLAYBOOK_FIELDS)) return
      PLAYBOOK_FIELDS.filter((field) => field !== 'phases').forEach((field) => {
        if (has(book, field) && (typeof book[field] !== 'string' || !book[field]))
          problem(`${label}.${field}`, 'nonEmpty')
      })
      if (!Array.isArray(book.phases)) {
        problem(`${label}.phases`, 'list')
        return
      }
      const seen = new Set<string>()
      book.phases.forEach((phase: unknown) => {
        const where = `${label}.phases`
        if (!mapping(phase, where, PHASE_FIELDS)) return
        const id = phase.id
        const at = typeof id === 'string' ? `${where}.${id}` : where
        if (typeof id !== 'string' || !ID_PATTERN.test(id)) problem(`${at}.id`, 'phaseId')
        else if (seen.has(id)) problem(`${at}.id`, 'duplicateId')
        else seen.add(id)
        Object.entries(PHASE_ENUMS).forEach(([field, choices]) => {
          if (has(phase, field)) oneOf(phase[field], choices, `${at}.${field}`)
        })
        ;['readOnly', 'isolate'].forEach((field) => {
          if (has(phase, field) && typeof phase[field] !== 'boolean')
            problem(`${at}.${field}`, 'bool')
        })
        if (
          has(phase, 'workers') &&
          (!isInt(phase.workers) || phase.workers < 1 || phase.workers > MAX_WORKERS)
        )
          problem(`${at}.workers`, 'intRange', { max: MAX_WORKERS })
        if (
          has(phase, 'provider') &&
          (typeof phase.provider !== 'string' || ![...providers, 'auto'].includes(phase.provider))
        )
          problem(`${at}.provider`, 'phaseProvider')
        ;['model', 'effort'].forEach((field) => {
          if (has(phase, field)) named(phase[field], `${at}.${field}`)
        })
        if (!has(phase, 'rules')) return
        if (!Array.isArray(phase.rules)) {
          problem(`${at}.rules`, 'list')
          return
        }
        phase.rules.forEach((rule: unknown) => {
          if (!mapping(rule, `${at}.rules`, ['if', 'use'])) return
          const use = rule.use
          if (!mapping(use, `${at}.rules.use`, ['tier', 'provider', 'model', 'effort'])) return
          if (has(use, 'tier')) oneOf(use.tier, TIERS, `${at}.rules.use.tier`)
          ;['model', 'effort'].forEach((field) => {
            if (has(use, field)) named(use[field], `${at}.rules.use.${field}`)
          })
        })
      })
    })
  }
  const picks = has(data, 'pickOrder') ? data.pickOrder : []
  if (!Array.isArray(picks)) {
    problem('pickOrder', 'list')
    return errors
  }
  picks.forEach((pick: unknown) => {
    if (!mapping(pick, 'pickOrder', ['when', 'playbook'])) return
    if (typeof pick.playbook !== 'string' || !isMap(books) || !has(books, pick.playbook))
      problem('pickOrder.playbook', 'pickPlaybook')
    if (typeof pick.when !== 'string' || !pick.when) problem('pickOrder.when', 'nonEmpty')
  })
  return errors
}
