import { BUILT_IN_PROVIDERS, type ProviderDef, routingPreset } from './catalog'
import { ordered, TOP_KEYS } from './exportKeys'
import { inventory, isMap, listedProviders } from './state.helpers'
import {
  type Patterns,
  type Playbook,
  type PlaybooksState,
  type Profile,
  type RouteState,
  type Tiers,
  type Workflow,
} from './state.types'
import { activeOrder, presetUsage, windowByToken, windowsOf } from './state.usage'
import { emitPlaybooksYaml, parsePlaybooksYaml } from './yaml'

export {
  condList,
  inventory,
  isMap,
  modelCost,
  modelOwner,
  modelsOf,
  providerLabel,
} from './state.helpers'
export {
  applyUse,
  canFallBack,
  evalCond,
  evalToken,
  finalize,
  isProblemCond,
  isSpareCond,
  nextProvider,
  phaseAlts,
  phaseBase,
  phaseSubject,
  phaseTitle,
  resolvePhase,
  resolveRoutingRole,
  supports,
  tierOf,
} from './state.resolve'
export {
  type Alt,
  type BudgetRule,
  type Chosen,
  type Cond,
  type Context,
  COST_TOKEN,
  type CostSubject,
  type Phase,
  type PhaseRule,
  type PhaseUse,
  type Playbook,
  type PlaybooksState,
  type PlaybookWorkflow,
  type Point,
  type Profile,
  type QuotaRule,
  type Resolution,
  type ResolvedUse,
  type RouteState,
  type RoutingWorkflow,
  type Spare,
  type Tiers,
  type TierUse,
  type UsageSource,
  type Workflow,
} from './state.types'
export {
  activeOrder,
  applyLiveUsage,
  bothCriticalNow,
  context,
  daysUntil,
  expiresOf,
  hasMainReading,
  hasReading,
  longWindow,
  lowProviders,
  mainLoad,
  presetUsage,
  profileNow,
  quotaNow,
  resetOf,
  routedVia,
  shownUsageSource,
  spareOf,
  spareProviders,
  tiersNow,
  usageKey,
  usageOf,
  usagePresetIds,
  windowByToken,
  windowRead,
  windowsOf,
} from './state.usage'

const SUGGESTED_USAGE_PERCENT = 80
// Opus runs out first, so it is also worth suggesting well before the rest.
const EARLY_OPUS_CONDITION = 'claude-opus-above:50'

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

function validate(data: unknown): Record<string, unknown> {
  if (!isMap(data) || !isMap(data.playbooks)) throw new Error('the file has no playbooks mapping')
  for (const [key, pb] of Object.entries(data.playbooks)) {
    if (
      !isMap(pb) ||
      !Array.isArray(pb.phases) ||
      pb.phases.some((phase) => !isMap(phase) || typeof phase.id !== 'string')
    )
      throw new Error(`playbook ${key} needs a phases list with an id on every phase`)
  }
  return data
}

function buildCatalog(
  data: Record<string, unknown>,
  providers: Record<string, ProviderDef>,
): Record<string, ProviderDef> {
  const catalog: Record<string, ProviderDef> = {}
  Object.entries(providers).forEach(([id, def]) => {
    catalog[id] = id in BUILT_IN_PROVIDERS ? def : { ...def, fromSkill: true }
  })
  const adapters = isMap(data.adapters) ? data.adapters : {}
  ;[...listedProviders(data), ...Object.keys(adapters)].forEach((id) => {
    if (typeof id !== 'string' || catalog[id]) return
    const adapter = adapters[id]
    catalog[id] = {
      label: id,
      agent: id,
      cli: isMap(adapter) && typeof adapter.command === 'string' ? adapter.command : id,
      adapter: 'custom',
      readOnly: false,
      effort:
        isMap(adapter) &&
        typeof adapter.effortFlag === 'string' &&
        adapter.effortFlag.startsWith('-'),
      reader: false,
      models: [],
      windows: [
        {
          key: 'credits',
          token: 'credits',
          label: 'credits',
          labelKey: 'credits',
          main: true,
          cycle: 'credit cycle',
          cycleKey: 'creditCycle',
        },
      ],
    }
  })
  return catalog
}

function buildPatterns(catalog: Record<string, ProviderDef>): Patterns {
  // The longest id first, or `acme` would match a condition about `acme-pro`
  const ids = Object.keys(catalog)
    .sort((a, b) => b.length - a.length)
    .map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')
  return {
    state: new RegExp(`^(${ids})-(low|spare)$`),
    above: new RegExp(`^(${ids})(?:-([a-z0-9]+))?-above:(\\d+)$`),
    problem: new RegExp(
      `^(budget-low|spent-above:[\\d.]+|both-low|all-low|(${ids})-(low|spare)|(${ids})(-[a-z0-9]+)?-above:\\d+)$`,
    ),
  }
}

function buildWorkflows(data: Record<string, unknown>): Record<string, Workflow> {
  const pickOrder = Array.isArray(data.pickOrder) ? data.pickOrder : []
  const pickRank = (key: string) => {
    if (key === 'complete') return -1
    const index = pickOrder.findIndex((item) => isMap(item) && item.playbook === key)
    return index === -1 ? 99 : index
  }
  const workflows: Record<string, Workflow> = {}
  Object.entries(data.playbooks as Record<string, Playbook>)
    .sort((a, b) => pickRank(a[0]) - pickRank(b[0]))
    .forEach(([key, pb]) => {
      workflows[`playbook:${key}`] = {
        id: `playbook:${key}`,
        kind: 'playbook',
        key,
        pb: clone(pb),
        positions: {},
        edited: false,
      }
    })
  const preset = routingPreset('balanced')
  workflows[APP_ROUTING_ID] = {
    id: APP_ROUTING_ID,
    kind: 'routing',
    key: 'balanced',
    roles: preset.roles,
    rules: preset.rules,
    positions: {},
    edited: false,
  }
  return workflows
}

export const APP_ROUTING_ID = 'routing:app'

export type AppRouting = {
  preset: string
  roles: ReadonlyArray<{
    name: string
    agent: string
    model: string | null
    effort: string | null
    readOnly: boolean
    fallback?: string | null
  }>
  rules: ReadonlyArray<{
    enabled: boolean
    kinds: readonly string[]
    efforts: readonly string[]
    gates: ReadonlyArray<{ agent: string; window: string; below: number }>
    role: string
  }>
}

export function syncAppRouting(s: PlaybooksState, routing: AppRouting) {
  const wf = s.workflows[APP_ROUTING_ID]
  if (!wf || wf.kind !== 'routing') return
  const seen = new Set<string>()
  wf.key = routing.preset
  wf.roles = routing.roles
    .filter((role) => !seen.has(role.name) && Boolean(seen.add(role.name)))
    .map((role) => ({
      name: role.name,
      agent: role.agent,
      model: role.model,
      effort: role.effort,
      readOnly: role.readOnly,
      fallback: role.fallback ?? null,
    }))
  wf.rules = routing.rules
    .filter((rule) => rule.enabled)
    .map((rule) => ({
      kinds: [...rule.kinds],
      efforts: [...rule.efforts],
      gates: rule.gates.map((gate) => ({ ...gate })),
      role: rule.role,
    }))
}

export function createPlaybooksState(
  text: string,
  today = new Date(),
  providers = BUILT_IN_PROVIDERS,
): PlaybooksState {
  const data = validate(parsePlaybooksYaml(text.replace(/^\r?\n/, '')))
  const catalog = buildCatalog(data, providers)
  const workflows = buildWorkflows(data)
  const profiles = clone(
    isMap(data.profiles)
      ? (data.profiles as Record<string, Profile>)
      : { base: { name: 'Base', summary: 'The tiers as written.' } },
  )
  const profile =
    typeof data.profile === 'string' && profiles[data.profile]
      ? data.profile
      : Object.keys(profiles)[0]
  const state: PlaybooksState = {
    data,
    catalog,
    patterns: buildPatterns(catalog),
    workflows,
    liveUsage: {},
    usageSource: {},
    wf: Object.keys(workflows)[0],
    task: 'all',
    usage: {},
    checks: 'pass',
    budget: 'ok',
    spent: 0,
    providers: [],
    routes: clone(isMap(data.routes) ? (data.routes as Record<string, RouteState>) : {}),
    profiles,
    profile,
    activeProfile: profile,
    simBothCritical: null,
    quota: {
      criticalThreshold: 80,
      stopAt: 95,
      whenLow: 'switch-provider',
      onBothCritical: 'ask',
      whenSpare: 'spend-strong',
      spareWithinHours: 24,
      spareMinLeft: 30,
      planEnds: {},
      ...clone(isMap(data.quota) ? data.quota : {}),
    },
    budgetRule: {
      warnAt: 80,
      whenLow: 'finish-and-report',
      ...clone(isMap(data.budget) ? data.budget : {}),
    },
    tiers: clone(isMap(data.tiers) ? (data.tiers as Tiers) : {}),
    globalEdited: false,
    layoutEdited: false,
  }
  state.providers = inventory(state)
  state.usage = presetUsage(state, 'now', today)
  return state
}

export function conditionList(s: PlaybooksState): string[] {
  return [
    ...activeOrder(s).flatMap((p) => [`${p}-low`, `${p}-spare`]),
    'all-low',
    'budget-low',
    'spent-above:5',
    'spent-above:20',
    'price-above:5',
    'price-above:15',
    ...(s.providers.includes('claude') && windowByToken(s, 'claude', 'opus')
      ? [EARLY_OPUS_CONDITION]
      : []),
    ...activeOrder(s).flatMap((p) =>
      windowsOf(s, p).map((w) => `${p}-${w.token}-above:${SUGGESTED_USAGE_PERCENT}`),
    ),
    'deep',
    'standard',
    'light',
    'narrow',
    'not narrow',
    'kind:research',
    'not kind:research',
    'kind:code',
    'kind:review',
    'kind:docs',
    'checks-failed',
    'checks-failed-twice',
    'report-weak',
    'conflict',
    'stuck',
    'no-pass',
    'findings-left',
  ]
}

export const builtInProviders = (s: PlaybooksState) =>
  Object.keys(s.catalog).filter(
    (id) =>
      s.catalog[id].adapter === 'built-in' &&
      (s.providers.includes(id) || id === 'claude' || id === 'codex'),
  )

export const workflowNow = (s: PlaybooksState) => s.workflows[s.wf]

export const isContentEdited = (s: PlaybooksState) =>
  s.globalEdited || Object.values(s.workflows).some((wf) => wf.edited)

export const isEdited = (s: PlaybooksState) => s.layoutEdited || isContentEdited(s)

const PB_KEYS = ['name', 'goal', 'pickWhen', 'saves', 'avoidWhen', 'source', 'next', 'phases']
const PHASE_KEYS = [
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
  'with',
  'after',
  'if',
  'then',
  'does',
  'returns',
  'limit',
  'gate',
  'rules',
]

export function exportData(s: PlaybooksState): Record<string, unknown> {
  const playbooks: Record<string, unknown> = {}
  Object.values(s.workflows).forEach((w) => {
    if (w.kind !== 'playbook') return
    playbooks[w.key] = ordered(
      {
        ...w.pb,
        phases: w.pb.phases.map((p) =>
          ordered(
            {
              ...p,
              rules: p.rules
                ? p.rules.map((rule) => ordered({ ...rule }, ['if', 'use']))
                : undefined,
            },
            PHASE_KEYS,
          ),
        ),
      },
      PB_KEYS,
    )
  })
  const d = s.data
  return ordered(
    {
      ...d,
      version: typeof d.version === 'number' ? d.version : 1,
      goal: d.goal ?? 'orchestrate-and-save',
      setup: d.setup,
      principles: d.principles ?? [],
      providers: s.providers,
      models: d.models,
      adapters: d.adapters,
      routes: Object.keys(s.routes).length ? s.routes : d.routes,
      tiers: s.tiers,
      quota: s.quota,
      budget: s.budgetRule,
      profile: s.activeProfile,
      profiles: s.profiles,
      pickOrder: d.pickOrder ?? [],
      playbooks,
      routing: d.routing,
      sources: d.sources ?? [],
    },
    TOP_KEYS,
  )
}

export const toYaml = (s: PlaybooksState) => emitPlaybooksYaml(exportData(s))
