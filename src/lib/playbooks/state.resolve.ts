import { EFFORT_CLASSES, OUTCOMES, type RoutingRoleDef } from './catalog'
import { modelPrice } from './prices'
import { condList, inventory, modelOwner } from './state.helpers'
import {
  type Alt,
  type Base,
  type Chosen,
  type Cond,
  type Context,
  COST_TOKEN,
  type CostSubject,
  type Phase,
  type PhaseRule,
  type PhaseUse,
  type PlaybooksState,
  type Resolution,
  type ResolvedUse,
  type RoutingWorkflow,
  type TierUse,
} from './state.types'
import {
  activeOrder,
  mainLoad,
  quotaNow,
  routedVia,
  tiersNow,
  usageOf,
  windowByToken,
} from './state.usage'

type Truth = boolean | 'maybe'

export function evalToken(
  s: PlaybooksState,
  token: string,
  c: Context,
  subject: CostSubject | null = null,
): Truth {
  const negated = token.startsWith('not ')
  const t = negated ? token.slice(4) : token
  let value: boolean
  let m: RegExpMatchArray | null
  if (t === 'narrow' || t.startsWith('kind:') || EFFORT_CLASSES.includes(t)) {
    if (c.all) return 'maybe'
    if (t === 'narrow') value = Boolean(c.task.narrow)
    else if (t.startsWith('kind:')) value = c.task.kind === t.slice(5)
    else value = c.task.effort === t
  } else if (t === 'both-low' || t === 'all-low')
    value = activeOrder(s).every((p) => c.low.includes(p))
  else if ((m = t.match(s.patterns.state)))
    value = (m[2] === 'low' ? c.low : c.spare).includes(m[1])
  else if ((m = t.match(s.patterns.above))) {
    const win = m[2] ? windowByToken(s, m[1], m[2]) : null
    value = (m[2] ? (win ? usageOf(s, m[1], win.key) : 0) : mainLoad(s, m[1])) >= Number(m[3])
  } else if ((m = t.match(COST_TOKEN))) {
    const price = m[1] === 'price' && subject ? modelPrice(subject.provider, subject.model) : null
    value = m[1] === 'spent' ? c.spent > Number(m[2]) : price !== null && price.input > Number(m[2])
  } else if (t === 'budget-low') value = c.budgetLow
  else if (t === 'checks-failed-twice') value = c.failedTwice
  else if (OUTCOMES.has(t)) value = c.failed
  else value = false
  return negated ? !value : value
}

export function evalCond(
  s: PlaybooksState,
  cond: Cond | undefined | null,
  c: Context,
  subject: CostSubject | null = null,
): Truth {
  let result: Truth = true
  for (const token of condList(cond)) {
    const value = evalToken(s, token, c, subject)
    if (value === false) return false
    if (value === 'maybe') result = 'maybe'
  }
  return result
}

export const isProblemCond = (s: PlaybooksState, cond: Cond | undefined | null) =>
  condList(cond).some((token) => s.patterns.problem.test(token.replace(/^not /, '')))

export const isSpareCond = (cond: Cond | undefined | null) =>
  condList(cond).some((token) => /-spare$/.test(token))

export const tierOf = (s: PlaybooksState, tier: string | null, provider: string): TierUse =>
  tier ? (tiersNow(s)[tier]?.[provider] ?? {}) : {}

export function finalize(s: PlaybooksState, u: Base): ResolvedUse {
  const defaults = tierOf(s, u.tier, u.provider)
  const effort =
    s.catalog[u.provider]?.effort === false ? null : (u.effort ?? defaults.effort ?? null)
  return {
    provider: u.provider,
    tier: u.tier,
    model: u.model ?? defaults.model ?? null,
    effort,
    via: routedVia(s, u.provider),
  }
}

export function applyUse(base: Base, use: PhaseUse = {}): Base {
  const next = { ...base }
  if (use.tier) {
    next.tier = use.tier
    next.model = null
    next.effort = null
  }
  if (use.provider && use.provider !== next.provider) {
    next.provider = use.provider
    next.model = null
  }
  if (use.model) next.model = use.model
  if (use.effort) next.effort = use.effort
  return next
}

const ruleFits = (s: PlaybooksState, rule: PhaseRule, provider: string) =>
  !rule.use?.model ||
  Boolean(rule.use.provider) ||
  [null, provider].includes(modelOwner(s, rule.use.model))

export const supports = (s: PlaybooksState, provider: string, p: Phase) =>
  !p.readOnly || s.catalog[provider]?.readOnly !== false

const leadProvider = (s: PlaybooksState) => inventory(s)[0] ?? 'claude'

const pinOf = (s: PlaybooksState, p: Phase) =>
  p.provider && p.provider !== 'auto' && s.providers.includes(p.provider) ? p.provider : null

export function phaseBase(s: PlaybooksState, p: Phase): Base {
  const provider =
    p.who === 'lead'
      ? leadProvider(s)
      : (pinOf(s, p) ??
        activeOrder(s).find((id) => supports(s, id, p)) ??
        activeOrder(s)[0] ??
        'claude')
  const keepModel = p.model && [null, provider].includes(modelOwner(s, p.model))
  return {
    provider,
    tier: p.tier ?? 'standard',
    model: keepModel ? (p.model ?? null) : null,
    effort: p.effort ?? null,
  }
}

export function nextProvider(
  s: PlaybooksState,
  from: string,
  p: Phase,
  c: Context | null,
): string | null {
  const order = activeOrder(s)
  const start = order.indexOf(from)
  for (let i = 1; i <= order.length; i++) {
    const id = order[(start + i + order.length) % order.length]
    if (id !== from && supports(s, id, p) && !(c?.low ?? []).includes(id)) return id
  }
  return null
}

export const phaseSubject = (s: PlaybooksState, p: Phase): CostSubject =>
  finalize(s, phaseBase(s, p))

export function resolvePhase(s: PlaybooksState, p: Phase, c: Context): Resolution {
  const lead = p.who === 'lead'
  const base = phaseBase(s, p)
  const subject = finalize(s, base)
  let chosen: Chosen | null = null
  let picked = base
  ;(p.rules ?? []).some((rule, i) => {
    if (!ruleFits(s, rule, base.provider) || evalCond(s, rule.if, c, subject) !== true) return false
    chosen = { i, cond: condList(rule.if), use: rule.use ?? {} }
    picked = applyUse(base, rule.use ?? {})
    return true
  })
  const found = chosen as Chosen | null
  const q = quotaNow(s)
  let switched = false
  let stuck = false
  if (!lead && c.low.includes(picked.provider)) {
    const next =
      found?.use.provider || q.whenLow !== 'switch-provider'
        ? null
        : nextProvider(s, picked.provider, p, c)
    if (next) {
      picked = { ...picked, provider: next, model: null }
      switched = true
    } else stuck = true
  }
  let spent: string | null = null
  const pinnedTo = found?.use.provider ?? pinOf(s, p)
  const spareTo = c.spare.find(
    (provider) =>
      !c.low.includes(provider) &&
      supports(s, provider, p) &&
      (!pinnedTo || picked.provider === provider),
  )
  const spareMode = q.whenSpare ?? 'ignore'
  if (
    !lead &&
    !stuck &&
    spareTo &&
    spareMode !== 'ignore' &&
    !c.budgetLow &&
    !(found && isProblemCond(s, found.cond))
  ) {
    const next: Base =
      spareMode === 'spend-strong'
        ? { provider: spareTo, tier: 'strong', model: null, effort: null }
        : { ...picked, provider: spareTo, model: picked.provider === spareTo ? picked.model : null }
    if (next.provider !== picked.provider || next.tier !== picked.tier) {
      picked = next
      spent = spareTo
    }
  }
  const plannedRule = (p.rules ?? []).find(
    (rule) =>
      ruleFits(s, rule, base.provider) &&
      !isProblemCond(s, rule.if) &&
      evalCond(s, rule.if, c, subject) === true,
  )
  const planned = finalize(s, plannedRule ? applyUse(base, plannedRule.use ?? {}) : base)
  return {
    lead,
    base: finalize(s, base),
    final: finalize(s, picked),
    planned,
    chosen: found,
    switched,
    stuck,
    spent,
  }
}

export function phaseAlts(s: PlaybooksState, p: Phase): Alt[] {
  const base = phaseBase(s, p)
  const alts: Alt[] = []
  ;(p.rules ?? []).forEach((rule, i) => {
    if (ruleFits(s, rule, base.provider))
      alts.push({
        key: `r${i}`,
        cond: condList(rule.if),
        use: finalize(s, applyUse(base, rule.use ?? {})),
        ruleIndex: i,
      })
  })
  const next = nextProvider(s, base.provider, p, null)
  if (
    p.who !== 'lead' &&
    quotaNow(s).whenLow === 'switch-provider' &&
    next &&
    !(p.rules ?? []).some((rule) => condList(rule.if).includes(`${base.provider}-low`))
  ) {
    alts.push({
      key: 'quota',
      cond: [`${base.provider}-low`],
      use: finalize(s, { ...base, provider: next, model: null }),
      implicit: true,
    })
  }
  return alts
}

export const canFallBack = (from: RoutingRoleDef, to: RoutingRoleDef | undefined | null) =>
  to != null && to.name !== from.name && (!from.readOnly || to.readOnly)

export const phaseTitle = (p: Phase) => p.role || p.id

const asUse = (role: RoutingRoleDef): ResolvedUse => ({
  provider: role.agent,
  tier: null,
  model: role.model,
  effort: role.effort,
  via: null,
})

export function resolveRoutingRole(
  wf: RoutingWorkflow,
  roleDef: RoutingRoleDef,
  c: Context,
): { resolved: Resolution; alts: Alt[] } {
  const fallback = roleDef.fallback ? wf.roles.find((r) => r.name === roleDef.fallback) : null
  const base = asUse(roleDef)
  const usable = canFallBack(roleDef, fallback)
  let final = base
  let switched = false
  let stuck = false
  if (c.low.includes(roleDef.agent)) {
    if (usable && fallback && !c.low.includes(fallback.agent)) {
      final = asUse(fallback)
      switched = true
    } else stuck = true
  }
  const alts: Alt[] = fallback
    ? [{ key: 'fallback', cond: [`${roleDef.agent}-low`], use: asUse(fallback), as: fallback.name }]
    : []
  return {
    resolved: {
      lead: false,
      base,
      final,
      planned: base,
      chosen: null,
      switched,
      stuck,
      spent: null,
    },
    alts,
  }
}
