import type { OrchestrationPlanner } from '../types'

/** The agents whose terminals get the orchestrator tools, in the order the UI lists them. */
export const PLANNER_AGENTS = [
  'claude',
  'codex',
  'antigravity',
] as const satisfies readonly OrchestrationPlanner[]

export function isPlannerAgent(agent: unknown): agent is OrchestrationPlanner {
  return (PLANNER_AGENTS as readonly unknown[]).includes(agent)
}
