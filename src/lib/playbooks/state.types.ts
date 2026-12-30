import {
  type BudgetId,
  type ChecksId,
  type ProviderDef,
  type QuotaWindow,
  type RoutingRoleDef,
  type RoutingRuleDef,
  type TaskDef,
  type TaskId,
  type Usage,
} from './catalog'
import type { DocProblem, FlowDoc } from './flowDoc'

export type Cond = string | string[]
export type PhaseUse = { tier?: string; provider?: string; model?: string; effort?: string }
export type PhaseRule = { if?: Cond; use?: PhaseUse }

export type Phase = {
  id: string
  role?: string
  who?: string
  tier?: string
  provider?: string
  model?: string
  effort?: string
  readOnly?: boolean
  workers?: number
  isolate?: boolean
  runner?: string
  with?: string
  after?: string
  if?: Cond
  then?: string
  does?: string
  returns?: string
  limit?: string | number
  gate?: string
  rules?: PhaseRule[]
  [key: string]: unknown
}

export type Playbook = {
  name: string
  goal?: string
  pickWhen?: string
  saves?: string
  avoidWhen?: string
  source?: string
  next?: string
  phases: Phase[]
  [key: string]: unknown
}

export type TierUse = { model?: string; effort?: string }
export type Tiers = Record<string, Record<string, TierUse>>

export type QuotaRule = {
  criticalThreshold: number
  stopAt: number
  whenLow: string
  onBothCritical: string
  whenSpare: string
  spareWithinHours: number
  spareMinLeft: number
  planEnds: Record<string, string>
  [key: string]: unknown
}

export type BudgetRule = { warnAt: number; whenLow: string; [key: string]: unknown }

export type Profile = {
  name?: string
  summary?: string
  order?: string[]
  quota?: Partial<QuotaRule>
  tiers?: Tiers
  [key: string]: unknown
}

export type RouteState = {
  port?: number
  running?: boolean
  carries?: string[]
  [key: string]: unknown
}
export type Point = { x: number; y: number }

export type PlaybookWorkflow = {
  id: string
  kind: 'playbook'
  key: string
  pb: Playbook
  positions: Record<string, Point>
  edited: boolean
  doc?: FlowDoc
  problems?: DocProblem[]
  alias?: Record<string, string>
  skips?: Record<string, string>
}

export type RoutingWorkflow = {
  id: string
  kind: 'routing'
  key: string
  roles: RoutingRoleDef[]
  rules: RoutingRuleDef[]
  positions: Record<string, Point>
  edited: boolean
}

export type Workflow = PlaybookWorkflow | RoutingWorkflow

export type Patterns = { state: RegExp; above: RegExp; problem: RegExp }

export type UsageSource =
  | { from: 'app' }
  | { from: 'skill'; observedAt: number }
  | { from: 'none'; reason: 'reset' | 'off' }

export type PlaybooksState = {
  data: Record<string, unknown>
  catalog: Record<string, ProviderDef>
  patterns: Patterns
  workflows: Record<string, Workflow>
  liveUsage: Usage
  usageSource: Record<string, UsageSource>
  wf: string
  task: TaskId
  usage: Usage
  checks: ChecksId
  budget: BudgetId
  spent: number
  providers: string[]
  routes: Record<string, RouteState>
  profiles: Record<string, Profile>
  profile: string
  activeProfile: string
  simBothCritical: string | null
  quota: QuotaRule
  budgetRule: BudgetRule
  tiers: Tiers
  globalEdited: boolean
  layoutEdited: boolean
}

export type Context = {
  all: boolean
  task: TaskDef
  low: string[]
  spare: string[]
  failed: boolean
  failedTwice: boolean
  budgetLow: boolean
  spent: number
}

export type CostSubject = { provider: string; model: string | null }

export const COST_TOKEN = /^(price|spent)-above:(\d+(?:\.\d{1,2})?)$/

export type ResolvedUse = {
  provider: string
  tier: string | null
  model: string | null
  effort: string | null
  via: string | null
}

export type Chosen = { i: number; cond: string[]; use: PhaseUse }

export type Resolution = {
  lead: boolean
  base: ResolvedUse
  final: ResolvedUse
  planned: ResolvedUse
  chosen: Chosen | null
  switched: boolean
  stuck: boolean
  spent: string | null
}

export type Alt = {
  key: string
  cond: string[]
  use: ResolvedUse
  ruleIndex?: number
  implicit?: boolean
  as?: string
  spare?: boolean
}

export type Spare =
  | {
      provider: string
      left: number
      hours: number
      cycle: QuotaWindow
      reason: 'plan'
      days: number
      reset: number | null
    }
  | { provider: string; left: number; hours: number; cycle: QuotaWindow; reason: 'reset' }

export type Base = {
  provider: string
  tier: string | null
  model: string | null
  effort: string | null
}
