import { describe, expect, it } from 'vitest'

import { DEFAULT_PREFERENCES } from '../types'
import { orchestrationForGoals, toggleGoal } from './goals'

const defaults = DEFAULT_PREFERENCES.orchestration
const BOTH = { claude: true, codex: true }
const CLAUDE = { claude: true, codex: false }
const CODEX = { claude: false, codex: true }

describe('orchestrationForGoals', () => {
  it('changes nothing when no goal was chosen, or only to explore', () => {
    expect(orchestrationForGoals(defaults, [], BOTH)).toBe(defaults)
    expect(orchestrationForGoals(defaults, ['explore'], BOTH)).toBe(defaults)
  })

  it.each([
    [['save'], 'economy', 'economy'],
    [['save', 'speed'], 'economy', 'parallel'],
  ] as const)('%j uses the %s preset with the %s strategy', (goals, preset, strategy) => {
    const next = orchestrationForGoals(defaults, goals, BOTH)
    expect(next.routing.preset).toBe(preset)
    expect(next.routing.rules.length).toBeGreaterThan(0)
    expect(next.skill.defaultStrategy).toBe(strategy)
  })

  it('keeps the roles and rules when only speed was chosen', () => {
    const next = orchestrationForGoals({ ...defaults, maxConcurrent: 2 }, ['speed'], BOTH)
    expect(next.roles).toBe(defaults.roles)
    expect(next.routing).toBe(defaults.routing)
    expect(next.skill.defaultStrategy).toBe('parallel')
    expect(next.maxConcurrent).toBe(4)
  })

  it('never lowers a higher limit of agents at once', () => {
    expect(
      orchestrationForGoals({ ...defaults, maxConcurrent: 9 }, ['speed'], BOTH).maxConcurrent,
    ).toBe(9)
  })

  it.each([
    ['claude', CLAUDE],
    ['codex', CODEX],
  ] as const)('only uses %s when it is the one installed', (agent, agents) => {
    const next = orchestrationForGoals(defaults, ['save'], agents)
    const used = new Set(next.routing.rules.map((rule) => rule.role))
    const roles = next.roles.filter((role) => used.has(role.name))
    expect(roles.length).toBeGreaterThan(0)
    expect(roles.every((role) => role.agent === agent)).toBe(true)
    expect(roles.every((role) => (agent === 'codex' ? role.model === null : role.model))).toBe(true)
  })
})

describe('toggleGoal', () => {
  it('marks and unmarks a goal', () => {
    expect(toggleGoal([], 'save')).toEqual(['save'])
    expect(toggleGoal(['save'], 'speed')).toEqual(['save', 'speed'])
    expect(toggleGoal(['save', 'speed'], 'save')).toEqual(['speed'])
  })

  it('keeps exploring apart from the other goals', () => {
    expect(toggleGoal(['save', 'speed'], 'explore')).toEqual(['explore'])
    expect(toggleGoal(['explore'], 'save')).toEqual(['save'])
    expect(toggleGoal(['explore'], 'explore')).toEqual([])
  })
})
