import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { translate } from '../i18n'
import { EFFORTS } from './catalog'
import { addPlaybook, attachDocs, deletePlaybook, duplicatePlaybook, tidyDoc } from './flowView'
import { buildGraph, fitView, type RoleNode } from './graph'
import { condLabel } from './labels'
import { claudeLiveUsage, codexLiveUsage } from './liveUsage'
import { effortOptionsFor, modelEfforts } from './modelEfforts'
import {
  APP_ROUTING_ID,
  applyLiveUsage,
  builtInProviders,
  context,
  createPlaybooksState,
  exportData,
  isContentEdited,
  isEdited,
  presetUsage,
  resolvePhase,
  syncAppRouting,
  toYaml,
  usageKey,
  workflowNow,
} from './state'
import { isSafeName, playbooksProblems } from './validate'
import { emitPlaybooksYaml, parsePlaybooksYaml, PlaybooksYamlError } from './yaml'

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

const TRICKY = [
  '1d',
  '4o',
  '2b',
  '0x10',
  '12:30',
  '1_000',
  '1e5',
  '.5',
  '+1',
  '-1',
  'true',
  'False',
  'null',
  'yes',
  'no',
  'on',
  'Off',
  'y',
  'N',
  '~',
  '',
  ' padded ',
  'a: b',
  'a #b',
  'key:',
  '@x',
  '`x',
  '*x',
  '&x',
  '!x',
  '%x',
  '|x',
  '>x',
  '-x',
  '?x',
  ',x',
  '[x]',
  '{x}',
  '#x',
  "it's",
  'say "hi"',
  'back\\slash',
  'tab\there',
  'line\nbreak',
  'nel\x85',
  'ls ',
  '2026-11-07',
  '.inf',
  '-.nan',
  'claude-opus-above:50',
  'not kind:research',
  'gpt-5.1',
]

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

  it('quotes every scalar the parsers would misread', () => {
    const root = {
      list: TRICKY,
      block: TRICKY.map((value) => ({ value, other: value })),
      map: Object.fromEntries(TRICKY.filter(Boolean).map((value, i) => [value, i])),
      nested: { deep: Object.fromEntries(TRICKY.map((value, i) => [`k${i}`, value])) },
    }
    expect(parsePlaybooksYaml(emitPlaybooksYaml(root))).toEqual(root)
  })

  it('leaves plain words and condition tokens unquoted', () => {
    const text = emitPlaybooksYaml({ a: ['kind:research', 'gpt-5.1-codex', 'claude/opus'] })
    expect(text).toContain('a: [kind:research, gpt-5.1-codex, claude/opus]')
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
    expect(exported).toEqual(parsed)

    const saved = toYaml(state)
    expect(parsePlaybooksYaml(saved)).toEqual(parsed)
    expect(toYaml(createPlaybooksState(saved))).toBe(saved)
  })
})

describe('playbooks state', () => {
  it('opens on complete, then the pick order, then the routing presets', () => {
    const state = createPlaybooksState(BUNDLED)
    const ids = Object.keys(state.workflows)
    expect(ids[0]).toBe('playbook:complete')
    expect(ids[1]).toBe('playbook:direct')
    expect(ids.at(-1)).toBe('routing:app')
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

  it('writes back the routing section exactly as the file held it', () => {
    expect(toYaml(createPlaybooksState(BUNDLED))).not.toContain('routing:')
    const routing = {
      basedOn: 'economy',
      roles: [{ name: 'scout', agent: 'claude', model: 'haiku', effort: 'low' }],
      rules: [{ when: { kinds: ['docs'] }, role: 'scout' }],
    }
    const text = emitPlaybooksYaml({ ...exportData(createPlaybooksState(BUNDLED)), routing })
    const state = createPlaybooksState(text)
    syncAppRouting(state, { preset: 'performance', roles: [], rules: [] })
    expect(exportData(state).routing).toEqual(routing)
  })

  it('shows the routing the app preferences hold, enabled rules only', () => {
    const state = createPlaybooksState(BUNDLED)
    syncAppRouting(state, {
      preset: 'custom',
      roles: [
        { name: 'scout', agent: 'claude', model: 'haiku', effort: 'low', readOnly: false },
        { name: 'scout', agent: 'codex', model: null, effort: null, readOnly: true },
      ],
      rules: [
        { enabled: false, kinds: ['code'], efforts: [], gates: [], role: 'scout' },
        { enabled: true, kinds: ['docs'], efforts: [], gates: [], role: 'scout' },
      ],
    })
    const wf = state.workflows[APP_ROUTING_ID]
    if (wf.kind !== 'routing') throw new Error('not routing')
    expect(wf.key).toBe('custom')
    expect(wf.roles).toEqual([
      {
        name: 'scout',
        agent: 'claude',
        model: 'haiku',
        effort: 'low',
        readOnly: false,
        fallback: null,
      },
    ])
    expect(wf.rules).toEqual([{ kinds: ['docs'], efforts: [], gates: [], role: 'scout' }])
  })

  it('previews a profile without changing the one the file saves', () => {
    const state = createPlaybooksState(BUNDLED)
    state.profile = 'savings'
    state.simBothCritical = 'block'
    expect(exportData(state).profile).toBe('base')
    expect((exportData(state).quota as Record<string, unknown>).onBothCritical).toBe('ask')
    expect(isEdited(state)).toBe(false)
    state.activeProfile = 'savings'
    expect(exportData(state).profile).toBe('savings')
  })

  it('lists new and copied playbooks in the pick order and drops deleted ones', () => {
    const state = createPlaybooksState(BUNDLED)
    attachDocs(state)
    const picks = () =>
      (state.data.pickOrder as Array<{ when: string; playbook: string }>).map((p) => p.playbook)
    const added = addPlaybook(state, 'New playbook')
    expect(picks().slice(-2)).toEqual([added.key, 'complete'])
    const direct = state.workflows['playbook:direct']
    if (direct.kind !== 'playbook') throw new Error('not a playbook')
    const copy = duplicatePlaybook(state, direct, 'Direct copy')
    expect(picks().slice(0, 2)).toEqual(['direct', copy.key])
    expect((state.data.pickOrder as Array<{ when: string }>)[1].when).toBe(
      'Narrow, clear task touching up to about 3 files',
    )
    expect(playbooksProblems(exportData(state))).toEqual([])
    deletePlaybook(state, copy)
    expect(picks()).not.toContain(copy.key)
  })

  it('keeps a tidy layout unsaved until the playbooks are saved', () => {
    const state = createPlaybooksState(BUNDLED)
    attachDocs(state)
    const wf = state.workflows['playbook:complete']
    if (wf.kind !== 'playbook') throw new Error('not a playbook')
    tidyDoc(state, wf)
    expect(state.layoutEdited).toBe(true)
    expect(isContentEdited(state)).toBe(false)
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
      reader: false,
    })
    expect(state.catalog.copilot).toMatchObject({
      label: 'Copilot',
      agent: 'copilot',
      adapter: 'built-in',
      readOnly: true,
      effort: true,
      reader: false,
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

describe('playbooks validation', () => {
  const bundled = () => exportData(createPlaybooksState(BUNDLED))

  it('accepts the bundled playbooks', () => {
    expect(playbooksProblems(bundled())).toEqual([])
  })

  it('takes model names the skill takes', () => {
    expect(isSafeName('gpt-5.1-codex')).toBe(true)
    expect(isSafeName('openai/gpt-4o:latest')).toBe(true)
    expect(isSafeName('-x')).toBe(false)
    expect(isSafeName('my model')).toBe(false)
    expect(isSafeName('a#b')).toBe(false)
    expect(isSafeName('a'.repeat(129))).toBe(false)
  })

  it('names what the skill would reject', () => {
    const data = bundled()
    const books = data.playbooks as Record<string, { phases: Array<Record<string, unknown>> }>
    books.complete.phases[0].model = 'bad model'
    books.complete.phases[0].workers = 40
    books.complete.phases[0].color = 'red'
    books.direct.phases.push({ ...books.direct.phases[0] })
    data.profile = 'missing'
    data.pickOrder = [{ when: '', playbook: 'nope' }]
    ;(data.quota as Record<string, unknown>).whenLow = 'panic'
    const codes = playbooksProblems(data).map((p) => `${p.code}:${p.path}`)
    expect(codes).toEqual(
      expect.arrayContaining([
        'safeName:playbooks.complete.phases.plan.model',
        'intRange:playbooks.complete.phases.plan.workers',
        'unknownField:playbooks.complete.phases.color',
        'duplicateId:playbooks.direct.phases.do.id',
        'profileMissing:profile',
        'pickPlaybook:pickOrder.playbook',
        'nonEmpty:pickOrder.when',
        'oneOf:quota.whenLow',
      ]),
    )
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
    state.wf = APP_ROUTING_ID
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
