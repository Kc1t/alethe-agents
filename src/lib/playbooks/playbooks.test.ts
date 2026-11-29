import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { translate } from '../i18n'
import { EFFORTS } from './catalog'
import { buildGraph, fitView, type RoleNode } from './graph'
import { condLabel } from './labels'
import { claudeLiveUsage, codexLiveUsage } from './liveUsage'
import {
  applyLiveUsage,
  builtInProviders,
  context,
  createPlaybooksState,
  effortOptionsFor,
  exportData,
  modelEfforts,
  presetUsage,
  resolvePhase,
  toYaml,
  usageKey,
  workflowNow,
} from './state'
import { parsePlaybooksYaml, PlaybooksYamlError } from './yaml'

const BUNDLED = readFileSync(
  resolve(__dirname, '../../../src-tauri/assets/skills/alethe/playbooks.yaml'),
  'utf8',
)
const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate('en', key, params)

const phase = (state: ReturnType<typeof createPlaybooksState>, playbook: string, id: string) => {
  const wf = state.workflows[`playbook:${playbook}`]
  if (wf.kind !== 'playbook') throw new Error('not a playbook')
  const found = wf.pb.phases.find((p) => p.id === id)
  if (!found) throw new Error(`no phase ${id}`)
  return found
}

describe('playbooks yaml', () => {
  it('reads the bundled playbooks', () => {
    const data = parsePlaybooksYaml(BUNDLED) as Record<string, unknown>
    expect(Object.keys(data.playbooks as object)).toContain('complete')
    expect(data.providers).toEqual(['claude', 'codex'])
  })

  it('names the line of an error', () => {
    expect(() => parsePlaybooksYaml('a: 1\n\tb: 2')).toThrow(PlaybooksYamlError)
    expect(() => parsePlaybooksYaml('a: 1\na: 2')).toThrow("line 2: duplicate mapping key 'a'")
    expect(() => parsePlaybooksYaml('a: yes')).toThrow('quote this scalar')
  })

  it('writes what it reads back unchanged', () => {
    const state = createPlaybooksState(BUNDLED)
    const once = toYaml(state)
    expect(parsePlaybooksYaml(once)).toEqual(exportData(state))
    expect(toYaml(createPlaybooksState(once))).toBe(once)
  })

  it('refuses a file without playbooks', () => {
    expect(() => createPlaybooksState('version: 1\n')).toThrow('the file has no playbooks mapping')
    expect(() => createPlaybooksState('playbooks:\n  a: { phases: [x] }\n')).toThrow(
      'playbook a needs a phases list',
    )
  })

  it('round-trips passive, models.efforts, adapter flags and unknown fields without loss', () => {
    const full = `version: 1
goal: orchestrate-and-save
setup:
  date: "2026-10-01"
  notes:
    - Found opencode and copilot
principles:
  - Keep briefs small.
providers: [claude, codex, opencode, copilot, kiro]
models:
  claude:
    - haiku
    - { id: sonnet, cost: 1, efforts: [low, medium, high] }
    - { id: gpt-x, efforts: [] }
  opencode:
    - { id: opencode-go/glm-5.3, efforts: [minimal, medium, max] }
  kiro:
    - { id: kiro-fast, efforts: [low, medium], customModelNote: fast }
adapters:
  kiro:
    command: kiro-cli
    args: [chat, "--no-interactive"]
    promptTransport: argument
    outputFormat: text
    modelFlag: "--model"
    effortFlag: "--effort"
    promptFlag: "-p"
    denyArgs:
      - "--deny-tool"
      - "shell({command})"
    checked: "kiro-cli chat --help"
    customAdapterFlag: true
  opencode:
    command: opencode
  copilot:
    command: copilot
routes:
  router9:
    port: 20128
    running: false
    carries: [claude]
tiers:
  cheap:
    claude: { model: haiku, effort: low }
  standard:
    claude: { model: sonnet, effort: medium }
  strong:
    claude: { model: opus, effort: high }
quota:
  criticalThreshold: 80
  stopAt: 95
  whenLow: switch-provider
  onBothCritical: ask
  whenSpare: spend-strong
  spareWithinHours: 24
  spareMinLeft: 30
  planEnds: {}
budget:
  warnAt: 80
  whenLow: finish-and-report
profile: base
profiles:
  base:
    name: Base
    summary: Default tiers.
pickOrder:
  - { when: "Anything", playbook: build }
playbooks:
  build:
    name: Build
    futureBookField: keep-book
    phases:
      - id: work
        role: builder
        tier: standard
        does: Implement the change.
        futurePhaseField: keep-phase
        rules:
          - if: deep
            use: { tier: strong, futureUseField: 2 }
            futureRuleField: keep-rule
routing:
  basedOn: balanced
  futureRoutingField: true
  roles:
    - name: scout
      agent: opencode
      model: default
      effort: low
      readOnly: true
      futureRoleField: keep-role
  rules:
    - when:
        kinds: [research]
        futureWhenField: keep-when
      onlyIf:
        - agent: claude
          window: opus
          below: 50
          futureGateField: 3
      role: scout
      futureRoutingRuleField: keep-routing-rule
sources: []
passive:
  checkEveryMinutes: 5
  spendStepUsd: 1.5
  askAboveWorkers: 4
  prefer: [opencode, claude]
futureTopKey:
  nested: [1, 2]
`
    const parsed = parsePlaybooksYaml(full) as Record<string, unknown>
    const state = createPlaybooksState(full)
    const exported = exportData(state)
    const withPresets = {
      ...parsed,
      routing: { ...(parsed.routing as object), presets: (exported.routing as never)['presets'] },
    }
    expect(Object.keys((exported.routing as never)['presets'])).toEqual(['economy', 'performance'])
    expect(exported).toEqual(withPresets)

    const saved = toYaml(state)
    expect(parsePlaybooksYaml(saved)).toEqual(withPresets)
    expect(toYaml(createPlaybooksState(saved))).toBe(saved)

    const other = Object.values(state.workflows).find(
      (w) => w.kind === 'routing' && w.key !== 'balanced',
    )!
    state.routingWf = other.id
    const switched = exportData(state)
    expect(switched.routing).toMatchObject({ basedOn: other.key, futureRoutingField: true })
    expect(switched.passive).toEqual(parsed.passive)
    expect(switched.futureTopKey).toEqual(parsed.futureTopKey)
  })
})

describe('playbooks state', () => {
  it('opens on complete, then the pick order, then the routing presets', () => {
    const state = createPlaybooksState(BUNDLED)
    const ids = Object.keys(state.workflows)
    expect(ids[0]).toBe('playbook:complete')
    expect(ids[1]).toBe('playbook:direct')
    expect(ids.slice(-3)).toEqual(['routing:economy', 'routing:balanced', 'routing:performance'])
  })

  it('moves a role to the next provider when its own runs low', () => {
    const state = createPlaybooksState(BUNDLED)
    state.task = 'code'
    const build = phase(state, 'complete', 'build')
    expect(resolvePhase(state, build, context(state)).final.provider).toBe('claude')

    state.usage = presetUsage(state, 'claude-5h')
    const resolved = resolvePhase(state, build, context(state))
    expect(resolved.switched).toBe(true)
    expect(resolved.final.provider).toBe('codex')
  })

  it('takes the first matching rule and the tier of the active profile', () => {
    const state = createPlaybooksState(BUNDLED)
    state.task = 'deep'
    const build = phase(state, 'complete', 'build')
    expect(resolvePhase(state, build, context(state)).final).toMatchObject({
      provider: 'claude',
      tier: 'strong',
      model: 'opus',
    })
    state.profile = 'savings'
    expect(resolvePhase(state, build, context(state)).final.model).toBe('sonnet')
  })

  it('keeps routing edits the file already holds', () => {
    const state = createPlaybooksState(BUNDLED)
    const routing = state.workflows['routing:economy']
    if (routing.kind !== 'routing') throw new Error('not routing')
    routing.roles[0].effort = 'high'
    state.routingWf = routing.id
    const reloaded = createPlaybooksState(toYaml(state))
    const kept = reloaded.workflows['routing:economy']
    expect(reloaded.routingWf).toBe('routing:economy')
    expect(kept.kind === 'routing' && kept.roles[0].effort).toBe('high')
  })

  it('keeps every routing preset, not only the active one', () => {
    const state = createPlaybooksState(BUNDLED)
    const economy = state.workflows['routing:economy']
    const balanced = state.workflows['routing:balanced']
    if (economy.kind !== 'routing' || balanced.kind !== 'routing') throw new Error('not routing')
    economy.roles[1] = { ...economy.roles[1], agent: 'opencode', model: 'opencode-go/glm-5.3' }
    balanced.roles[0].effort = 'high'
    state.routingWf = 'routing:performance'
    const saved = exportData(state).routing as Record<string, unknown>
    expect(saved.basedOn).toBe('performance')
    expect(Object.keys(saved.presets as object)).toEqual(['economy', 'balanced'])

    const reloaded = createPlaybooksState(toYaml(state))
    const kept = reloaded.workflows['routing:economy']
    const keptBalanced = reloaded.workflows['routing:balanced']
    expect(reloaded.routingWf).toBe('routing:performance')
    expect(kept.kind === 'routing' && kept.roles[1]).toMatchObject({
      agent: 'opencode',
      model: 'opencode-go/glm-5.3',
    })
    expect(keptBalanced.kind === 'routing' && keptBalanced.roles[0].effort).toBe('high')
  })

  it('reads the presets the skill editor saves, the active block winning', () => {
    const yaml = `${BUNDLED}
routing:
  basedOn: economy
  roles:
    - { name: builder, agent: agy, model: gemini-3.8-flash-high, effort: default, readOnly: false }
  rules:
    - when: {}
      role: builder
  presets:
    economy:
      roles:
        - { name: ignored, agent: codex, model: default, effort: low, readOnly: true }
      rules: []
    performance:
      roles:
        - { name: expert, agent: claude, model: opus, effort: high, readOnly: false }
      rules:
        - when: { efforts: [deep] }
          role: expert
`
    const state = createPlaybooksState(yaml)
    const economy = state.workflows['routing:economy']
    const performance = state.workflows['routing:performance']
    expect(state.routingWf).toBe('routing:economy')
    expect(economy.kind === 'routing' && economy.roles.map((r) => r.agent)).toEqual(['agy'])
    expect(performance.kind === 'routing' && performance.rules[0]).toMatchObject({
      efforts: ['deep'],
      role: 'expert',
    })
  })

  it('switches to the live reading only while usage is untouched', () => {
    const state = createPlaybooksState(BUNDLED)
    applyLiveUsage(state, { claude: { short: 50, week: 60, opus: 10, reset: 30, expires: null } })
    expect(usageKey(state)).toBe('now')
    expect(state.usage.claude.short).toBe(50)

    const edited = createPlaybooksState(BUNDLED)
    edited.usage = presetUsage(edited, 'codex-out')
    applyLiveUsage(edited, { claude: { short: 50 } })
    expect(usageKey(edited)).toBe('codex-out')
  })

  it('treats opencode and copilot as built-in providers even if adapters lists them', () => {
    const yaml = `version: 1
providers: [claude, opencode, copilot, kiro]
adapters:
  opencode:
    command: opencode
  copilot:
    command: copilot
  kiro:
    command: kiro-cli
    effortFlag: "--effort"
    promptFlag: "-p"
    denyArgs: ["--deny-tool", "shell({command})"]
playbooks:
  direct:
    name: Direct
    phases:
      - { id: plan, role: planner, who: lead, tier: strong, then: done }
`
    const state = createPlaybooksState(yaml)
    expect(state.catalog.opencode).toMatchObject({
      label: 'OpenCode',
      agent: 'opencode',
      adapter: 'built-in',
      readOnly: true,
      effort: true,
      reader: true,
    })
    expect(state.catalog.copilot).toMatchObject({
      label: 'Copilot',
      agent: 'copilot',
      adapter: 'built-in',
      readOnly: true,
      effort: true,
      reader: true,
    })
    expect(state.catalog.kiro).toMatchObject({
      adapter: 'custom',
      effort: true,
    })
    expect(builtInProviders(state)).toEqual(
      expect.arrayContaining(['claude', 'codex', 'opencode', 'copilot']),
    )
    expect(builtInProviders(state)).not.toContain('kiro')
  })

  it('reads model effort lists and narrows effort options while preserving unknown fallback', () => {
    const yaml = `version: 1
providers: [claude]
models:
  claude:
    - haiku
    - { id: sonnet, cost: 1, efforts: [low, medium, high] }
    - { id: gpt-x, efforts: [] }
playbooks:
  direct:
    name: Direct
    phases:
      - { id: plan, role: planner, who: lead, tier: strong, then: done }
`
    const state = createPlaybooksState(yaml)
    expect(modelEfforts(state, 'claude', 'sonnet')).toEqual(['low', 'medium', 'high'])
    expect(modelEfforts(state, 'claude', 'gpt-x')).toEqual([])
    expect(modelEfforts(state, 'claude', 'haiku')).toBeNull()

    expect(effortOptionsFor(state, 'claude', 'sonnet')).toEqual(['low', 'medium', 'high'])
    expect(effortOptionsFor(state, 'claude', 'gpt-x')).toEqual([])
    expect(effortOptionsFor(state, 'claude', 'gpt-x', 'high')).toEqual(['high'])
    expect(effortOptionsFor(state, 'claude', 'haiku')).toEqual(EFFORTS)
  })
})

describe('playbooks graph', () => {
  it('lights the path a narrow task takes', () => {
    const state = createPlaybooksState(BUNDLED)
    state.task = 'narrow'
    const graph = buildGraph(state, t, workflowNow(state))
    expect(graph.sim.reached.has('phase:quick')).toBe(true)
    expect(graph.sim.reached.has('phase:build')).toBe(false)
    const decision = graph.nodes.find((n) => n.id === 'dec:quick')
    expect(decision?.type === 'decision' && decision.text).toBe('Narrow task?')
  })

  it('opens the escalation chain only when checks fail', () => {
    const state = createPlaybooksState(BUNDLED)
    state.task = 'code'
    const passing = buildGraph(state, t, workflowNow(state))
    const fixer = passing.nodes.find((n): n is RoleNode => n.type === 'role' && n.title === 'fixer')
    expect(fixer).toBeDefined()
    expect(passing.sim.reached.has(fixer!.id)).toBe(false)
    state.checks = 'fail'
    expect(buildGraph(state, t, workflowNow(state)).sim.reached.has(fixer!.id)).toBe(true)
  })

  it('blocks every worker when all providers are low and the rule says block', () => {
    const state = createPlaybooksState(BUNDLED)
    state.usage = presetUsage(state, 'all-out')
    state.quota.onBothCritical = 'block'
    expect(buildGraph(state, t, workflowNow(state)).sim.blocked).toBe(true)
  })

  it('draws a routing preset from the planner down to the result', () => {
    const state = createPlaybooksState(BUNDLED)
    state.wf = 'routing:balanced'
    const graph = buildGraph(state, t, workflowNow(state))
    expect(graph.nodes.map((n) => n.id)).toEqual(
      expect.arrayContaining(['entry', 'role:scout', 'role:builder', 'role:expert', 'end']),
    )
    expect(graph.sim.reached.has('end')).toBe(true)
  })

  it('fits the whole flow into the view', () => {
    const state = createPlaybooksState(BUNDLED)
    const view = fitView(buildGraph(state, t, workflowNow(state)), 800, 600)
    expect(view.k).toBeGreaterThan(0.2)
    expect(view.k).toBeLessThanOrEqual(1.25)
  })

  it('labels conditions in words', () => {
    const state = createPlaybooksState(BUNDLED)
    expect(condLabel(state, t, 'claude-opus-above:50')).toBe('Claude opus wk over 50%')
    expect(condLabel(state, t, 'not kind:research')).toBe('not research task')
    expect(condLabel(state, t, 'codex-spare')).toBe('Codex quota would be lost')
  })
})

describe('playbooks live usage', () => {
  it('turns the app readings into quota windows', () => {
    const now = Date.parse('2026-10-31T12:00:00Z')
    expect(
      claudeLiveUsage(
        {
          five_hour: { utilization: 12.4, resets_at: '2026-10-31T14:00:00Z' },
          seven_day: { utilization: 70.6, resets_at: '2026-11-02T12:30:00Z' },
          seven_day_opus: { utilization: 3, resets_at: '' },
        },
        now,
      ),
    ).toEqual({ short: 12, week: 71, opus: 3, reset: 49, expires: null })
    expect(
      codexLiveUsage(
        {
          primary: { used_percent: 40, window_minutes: 300, resets_at_ms: 0 },
          secondary: {
            used_percent: 9.5,
            window_minutes: 10080,
            resets_at_ms: now + 3 * 3_600_000,
          },
          plan: 'plus',
          rate_limited: false,
          reset_credits: 0,
        },
        now,
      ),
    ).toEqual({ short: 40, week: 10, reset: 3, expires: null })
  })
})
