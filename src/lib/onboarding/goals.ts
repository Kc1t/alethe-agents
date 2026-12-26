import { withValidFallbacks } from '../orchestrator/orchestrationSettings'
import { applyRoutingPreset } from '../orchestrator/routingPresets'
import type { OrchestrationRole, OrchestrationSettings } from '../types'

/** What a person can say matters most to them on the first launch. Any mix is valid. */
export const ONBOARDING_GOALS = ['save', 'speed', 'explore'] as const
export type OnboardingGoal = (typeof ONBOARDING_GOALS)[number]

/** The two agents the routing presets are written for. */
export type RoutedAgents = { claude: boolean; codex: boolean }

const MIN_TOGETHER = 4

/** The closest role on the other agent, for someone who has only one of the two. */
function onOtherAgent(role: OrchestrationRole): OrchestrationRole {
  if (role.agent === 'codex') {
    const light = role.effort === 'low'
    return { ...role, agent: 'claude', model: light ? 'haiku' : 'sonnet' }
  }
  const effort = role.model === 'haiku' ? 'low' : role.model === 'opus' ? 'high' : 'medium'
  return { ...role, agent: 'codex', model: null, effort }
}

/** A role on a CLI that is not on this computer would only fail, so it moves to the one that is. */
function fitRoles(roles: OrchestrationRole[], agents: RoutedAgents): OrchestrationRole[] {
  if (agents.claude === agents.codex) return roles
  const missing = agents.claude ? 'codex' : 'claude'
  return roles.map((role) => (role.agent === missing ? onOtherAgent(role) : role))
}

/** Marks or unmarks a goal. Just exploring means no other goal, so it stands alone. */
export function toggleGoal(
  goals: readonly OnboardingGoal[],
  goal: OnboardingGoal,
): OnboardingGoal[] {
  if (goals.includes(goal)) return goals.filter((entry) => entry !== goal)
  if (goal === 'explore') return ['explore']
  return [...goals.filter((entry) => entry !== 'explore'), goal]
}

/** The delegation settings the chosen goals stand for. Exploring leaves everything as it was. */
export function orchestrationForGoals(
  current: OrchestrationSettings,
  goals: readonly OnboardingGoal[],
  agents: RoutedAgents,
): OrchestrationSettings {
  const speed = goals.includes('speed')
  const save = goals.includes('save')
  if (!speed && !save) return current
  const next: OrchestrationSettings = {
    ...current,
    skill: { ...current.skill, defaultStrategy: speed ? 'parallel' : 'economy' },
  }
  if (speed) next.maxConcurrent = Math.max(current.maxConcurrent, MIN_TOGETHER)
  if (!save) return next
  const applied = applyRoutingPreset('economy', current.roles)
  return {
    ...next,
    roles: withValidFallbacks(fitRoles(applied.roles, agents)),
    routing: { ...current.routing, preset: 'economy', rules: applied.rules },
  }
}
