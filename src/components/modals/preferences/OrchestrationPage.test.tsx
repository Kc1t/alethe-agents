import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { orchestratorCodexModels } from '../../../lib/tauri/orchestrator'
import {
  DEFAULT_ROUTER9_PREFERENCES,
  EMPTY_PROJECTS_FILE,
  type OrchestrationRole,
} from '../../../lib/types'
import { useProjectsStore } from '../../../stores/projectsStore'
import { OrchestrationPage } from './OrchestrationPage'

const PLAYBOOKS_YAML = vi.hoisted(() =>
  [
    'pickOrder:',
    '  - { when: "Independent modules to change at once", playbook: parallel-worktrees }',
    'playbooks:',
    '  parallel-worktrees:',
    '    name: Parallel worktrees',
    '    phases:',
    '      - id: plan',
    '        who: lead',
    '      - id: build',
    '        runner: parallel',
    '      - id: review',
    '        runner: quality',
  ].join('\n'),
)

vi.mock('../../../lib/tauri/orchestrator', () => ({
  orchestratorPlaybooks: vi.fn(async () => ({
    text: PLAYBOOKS_YAML,
    path: 'playbooks.yaml',
    custom: false,
  })),
  orchestratorDefaultRuleSets: vi.fn(async () => [
    { id: 'general', name: 'General', text: 'always', when: '' },
    { id: 'backend', name: 'Backend', text: 'server', when: 'APIs and databases.' },
  ]),
  orchestratorCodexModels: vi.fn(async () => [
    { model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', defaultEffort: 'low', efforts: ['low', 'ultra'] },
    { model: 'gpt-6-astra', name: 'GPT-6 Astra', defaultEffort: 'medium', efforts: ['medium'] },
  ]),
}))

const reviewer: OrchestrationRole = {
  name: 'reviewer',
  agent: 'codex',
  model: 'gpt-6.1-sol',
  effort: 'low',
  readOnly: true,
  timeoutSeconds: 600,
}

const orchestration = () => useProjectsStore.getState().preferences.orchestration

function withRoles(roles: OrchestrationRole[]) {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: true })
  const { preferences, setPreferences } = useProjectsStore.getState()
  setPreferences({ orchestration: { ...preferences.orchestration, roles } })
}

function choose(control: string, option: string) {
  fireEvent.click(screen.getByRole('button', { name: control }))
  fireEvent.click(screen.getByRole('option', { name: option }))
}

function section(id: string) {
  const element = document.querySelector<HTMLElement>(`[data-setting-id="${id}"]`)
  if (!element) throw new Error(`no section ${id}`)
  return within(element)
}

function openAdvanced(id: string) {
  fireEvent.click(section(id).getByRole('button', { name: 'Advanced' }))
}

function pickStrategy(name: string) {
  const group = screen.getByRole('radiogroup', { name: 'Default strategy' })
  fireEvent.click(within(group).getByRole('radio', { name }))
}

function openTab(name: string) {
  fireEvent.click(screen.getByRole('tab', { name }))
}

function openProfiles() {
  openTab('Routing')
  fireEvent.click(screen.getByRole('button', { name: 'Execution profiles' }))
}

function edit(role: string) {
  const toggle = screen.getByRole('button', { name: `Edit ${role}` })
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle)
}

beforeEach(() => withRoles([]))

// The Orchestration category of Preferences (#254).
describe('OrchestrationPage', { timeout: 20_000 }, () => {
  it('saves the bundled skill backend, strategy, and provider switching policy', () => {
    render(<OrchestrationPage />)

    openAdvanced('orchestration-strategy')
    choose('Backend', 'Local skill only')
    pickStrategy('Economy')
    choose('Spare quota on', 'Claude Code')
    choose('When a plan names it', 'Switch to another')
    choose('Preferred provider', 'Kimi Code')

    expect(orchestration().skill).toEqual({
      backend: 'skill',
      defaultStrategy: 'economy',
      providerSwitch: 'automatic',
      conserveProvider: 'claude',
      preferredProvider: 'kimi',
    })
  })

  it('asks what to do with a spared provider only once one is chosen', () => {
    render(<OrchestrationPage />)

    expect(screen.queryByRole('button', { name: 'When a plan names it' })).toBeNull()
    choose('Spare quota on', 'Codex')
    expect(screen.getByRole('button', { name: 'When a plan names it' })).toBeTruthy()
  })

  it('previews the selected strategy and shows 9router only for the default route', () => {
    render(<OrchestrationPage />)

    pickStrategy('Quality')
    expect(screen.getByRole('radio', { name: 'Quality' }).getAttribute('aria-checked')).toBe('true')
    openTab('Preview')
    expect(screen.getByRole('region', { name: 'Strategy architecture' })).toBeTruthy()
    expect(screen.getByText('Worker 2 · review')).toBeTruthy()
    expect(screen.queryByText('9router')).toBeNull()

    act(() => {
      useProjectsStore.getState().setPreferences({
        router9: { ...DEFAULT_ROUTER9_PREFERENCES, enabled: true, defaultForNewAgents: true },
      })
    })
    expect(screen.getByText('9router')).toBeTruthy()
  })

  it('adds a role that the orchestrator can run as soon as it appears', () => {
    render(<OrchestrationPage />)
    openProfiles()

    fireEvent.click(screen.getByRole('button', { name: 'Add role' }))

    expect(screen.getByRole('button', { name: 'Edit role-1' }).getAttribute('aria-expanded')).toBe(
      'true',
    )
    expect(orchestration().roles).toEqual([
      {
        name: 'role-1',
        agent: 'codex',
        model: null,
        effort: null,
        readOnly: false,
        timeoutSeconds: null,
      },
    ])
  })

  it('offers the models Codex reports and the efforts the chosen one accepts', async () => {
    withRoles([reviewer])
    render(<OrchestrationPage />)
    openProfiles()
    // Let the model list Codex reports arrive.
    await act(async () => {})

    edit('reviewer')
    choose('Model for reviewer', 'GPT-6 Astra')
    // The effort it had is not one the new model accepts.
    expect(orchestration().roles[0]).toMatchObject({ model: 'gpt-6-astra', effort: null })

    fireEvent.click(screen.getByRole('button', { name: 'Effort for reviewer' }))
    expect(screen.queryByRole('option', { name: 'ultra' })).toBeNull()
    fireEvent.click(screen.getByRole('option', { name: 'medium' }))
    expect(orchestration().roles[0]).toMatchObject({ effort: 'medium' })
  })

  it('still offers the Codex efforts when Codex does not list its models', async () => {
    vi.mocked(orchestratorCodexModels).mockRejectedValueOnce(
      new Error('codex did not list its models in time'),
    )
    withRoles([{ ...reviewer, effort: null }])
    render(<OrchestrationPage />)
    openProfiles()
    await act(async () => {})

    edit('reviewer')
    expect(screen.getByText(/list the Codex models/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Effort for reviewer' }))
    expect(screen.getByRole('option', { name: 'xhigh' })).toBeTruthy()
    fireEvent.click(screen.getByRole('option', { name: 'medium' }))
    expect(orchestration().roles[0]).toMatchObject({ effort: 'medium' })
  })

  it('offers the Codex efforts while Codex is still listing its models', () => {
    vi.mocked(orchestratorCodexModels).mockReturnValueOnce(new Promise(() => {}))
    withRoles([{ ...reviewer, effort: null }])
    render(<OrchestrationPage />)
    openProfiles()

    edit('reviewer')
    fireEvent.click(screen.getByRole('button', { name: 'Effort for reviewer' }))
    expect(screen.getByRole('option', { name: 'high' })).toBeTruthy()
  })

  it('offers the efforts Claude Code takes for a Claude role', () => {
    withRoles([
      {
        name: 'executor',
        agent: 'claude',
        model: 'claude-opus-5-5',
        effort: null,
        readOnly: false,
        timeoutSeconds: null,
      },
    ])
    render(<OrchestrationPage />)
    openProfiles()

    edit('executor')
    fireEvent.click(screen.getByRole('button', { name: 'Effort for executor' }))
    expect(screen.getByRole('option', { name: 'max' })).toBeTruthy()
    fireEvent.click(screen.getByRole('option', { name: 'high' }))

    expect(orchestration().roles[0]).toMatchObject({ agent: 'claude', effort: 'high' })
  })

  it('drops what only Codex has when a role moves to Claude', () => {
    withRoles([reviewer])
    render(<OrchestrationPage />)
    openProfiles()

    edit('reviewer')
    choose('Agent for reviewer', 'Claude Code')

    expect(orchestration().roles[0]).toMatchObject({
      agent: 'claude',
      model: null,
      effort: null,
      readOnly: false,
    })
  })

  it('does not save a rename that takes the name of another role', () => {
    const writer: OrchestrationRole = {
      name: 'writer',
      agent: 'claude',
      model: null,
      effort: null,
      readOnly: false,
      timeoutSeconds: null,
    }
    withRoles([writer, reviewer])
    render(<OrchestrationPage />)
    openProfiles()

    edit('writer')
    fireEvent.change(screen.getByRole('textbox', { name: 'Name of role writer' }), {
      target: { value: 'reviewer' },
    })

    // Saved, it would hand the reviewer's name to a writable Claude role.
    expect(orchestration().roles.map((role) => role.name)).toEqual(['writer', 'reviewer'])
    expect(screen.getByText(/Use a unique name/)).toBeTruthy()
  })

  it('saves how many workers run at the same time', () => {
    render(<OrchestrationPage />)
    openTab('Limits')

    fireEvent.click(screen.getByRole('button', { name: 'More workers at once' }))

    expect(orchestration().maxConcurrent).toBe(5)
  })

  // Codex plugins a worker starts without (#266).
  it('saves the Codex plugins workers start without, one id per line or comma', () => {
    render(<OrchestrationPage />)
    openTab('Limits')

    openAdvanced('orchestration-workers')
    fireEvent.change(screen.getByRole('textbox', { name: 'Codex plugins off in workers' }), {
      target: { value: 'claude-mem@claude-mem-local, ecc@ecc\nponytail@ponytail' },
    })

    expect(orchestration().workerDisabledPlugins).toEqual([
      'claude-mem@claude-mem-local',
      'ecc@ecc',
      'ponytail@ponytail',
    ])
  })

  // A role's fallback while its provider is running out (#268).
  it('offers as fallback only the roles a role may run as', () => {
    const executor: OrchestrationRole = {
      name: 'executor',
      agent: 'claude',
      model: null,
      effort: null,
      readOnly: false,
      timeoutSeconds: null,
    }
    withRoles([reviewer, executor, { ...reviewer, name: 'reviewer-b' }])
    render(<OrchestrationPage />)
    openProfiles()

    // A read-only role cannot fall back to the writable executor.
    edit('reviewer')
    fireEvent.click(screen.getByRole('button', { name: 'Fallback for reviewer' }))
    expect(screen.queryByRole('option', { name: 'executor' })).toBeNull()
    fireEvent.click(screen.getByRole('option', { name: 'reviewer-b' }))
    expect(orchestration().roles[0]).toMatchObject({ name: 'reviewer', fallback: 'reviewer-b' })

    edit('executor')
    choose('Fallback for executor', 'reviewer')
    expect(orchestration().roles[1]).toMatchObject({ name: 'executor', fallback: 'reviewer' })
  })

  it('keeps a fallback pointing at a role that is renamed, and drops it when that role goes', () => {
    withRoles([
      { ...reviewer, fallback: 'reviewer-b' },
      { ...reviewer, name: 'reviewer-b' },
    ])
    render(<OrchestrationPage />)
    openProfiles()

    edit('reviewer-b')
    fireEvent.change(screen.getByRole('textbox', { name: 'Name of role reviewer-b' }), {
      target: { value: 'reviewer-c' },
    })
    expect(orchestration().roles[0].fallback).toBe('reviewer-c')

    fireEvent.click(screen.getByRole('button', { name: 'Remove reviewer-c' }))
    expect(orchestration().roles[0].fallback ?? null).toBeNull()
  })

  // A role row for one orchestrator (#276).
  it('gives a role one row per orchestrator under the same name', () => {
    withRoles([
      { ...reviewer, name: 'lead', fallback: 'reviewer' },
      reviewer,
      { ...reviewer, name: 'reviewer-b' },
    ])
    render(<OrchestrationPage />)
    openProfiles()

    edit('reviewer')
    choose('Planner for reviewer', 'Codex')
    expect(orchestration().roles[1]).toMatchObject({ name: 'reviewer', orchestrator: 'codex' })

    // The same name for another orchestrator is a second row, not a clash, and a fallback that
    // names it stays where it was.
    edit('reviewer-b')
    fireEvent.change(screen.getByRole('textbox', { name: 'Name of role reviewer-b' }), {
      target: { value: 'reviewer' },
    })
    expect(orchestration().roles[2].name).toBe('reviewer')
    expect(orchestration().roles[2].orchestrator).toBeUndefined()
    // The fallback options list each name once.
    edit('lead')
    fireEvent.click(screen.getByRole('button', { name: 'Fallback for lead' }))
    expect(screen.getAllByRole('option', { name: 'reviewer' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Fallback for lead' }))

    // That row cannot become a second Codex row of reviewer.
    edit('reviewer')
    fireEvent.click(screen.getByRole('button', { name: 'Planner for reviewer' }))
    expect(screen.getByRole('option', { name: 'Codex' })).toBeDisabled()
    fireEvent.click(screen.getByRole('option', { name: 'Claude Code' }))
    expect(orchestration().roles[2]).toMatchObject({ name: 'reviewer', orchestrator: 'claude' })
    expect(orchestration().roles[0].fallback).toBe('reviewer')
  })

  it('saves how every planner should think, and shows it on the Preview tab', () => {
    render(<OrchestrationPage />)
    openTab('Agents')

    fireEvent.click(screen.getByRole('button', { name: 'Edit Planner' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'How the planner should think' }), {
      target: { value: 'State the plan in one line.\nThen delegate.' },
    })
    expect(orchestration().plannerInstructions).toBe('State the plan in one line.\nThen delegate.')

    openTab('Preview')
    const agents = within(screen.getByRole('region', { name: 'Agents the planner can call' }))
    expect(agents.getByText('State the plan in one line.')).toBeTruthy()
  })

  it('lists the agents the planner can call and the limits in use, each linked to its tab', async () => {
    render(<OrchestrationPage />)
    openTab('Preview')

    const agents = within(screen.getByRole('region', { name: 'Agents the planner can call' }))
    expect(await agents.findByText('APIs and databases.')).toBeTruthy()
    expect(agents.getByText('Only Alethe’s instructions')).toBeTruthy()
    const limits = within(screen.getByRole('region', { name: 'Limits' }))
    expect(limits.getByText('80%')).toBeTruthy()

    fireEvent.click(limits.getByRole('button', { name: 'Edit Workers at once in Limits' }))
    expect(screen.getByRole('tab', { name: 'Limits' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('button', { name: 'More workers at once' })).toBeTruthy()

    openTab('Preview')
    const again = within(screen.getByRole('region', { name: 'Agents the planner can call' }))
    fireEvent.click(await again.findByRole('button', { name: /Backend/ }))
    expect(screen.getByRole('tab', { name: 'Agents' }).getAttribute('aria-selected')).toBe('true')
  })

  it('lists the playbooks in the order the planner picks them and opens one in the editor', async () => {
    const onOpenPlaybooks = vi.fn()
    render(<OrchestrationPage onOpenPlaybooks={onOpenPlaybooks} />)
    openTab('Preview')

    const playbooks = within(
      screen.getByRole('region', { name: 'Playbooks the planner can follow' }),
    )
    const parallel = await playbooks.findByRole('button', {
      name: 'Open Parallel worktrees in Playbooks',
    })
    expect(within(parallel).getByText('Independent modules to change at once')).toBeTruthy()
    expect(within(parallel).getByText('Parallel · Quality')).toBeTruthy()

    fireEvent.click(parallel)
    expect(onOpenPlaybooks).toHaveBeenCalledWith('parallel-worktrees')
  })

  it('counts on the Preview tab what planners may not call', () => {
    render(<OrchestrationPage />)
    openTab('Preview')
    expect(screen.getByText('Everything')).toBeTruthy()

    const { preferences, setPreferences } = useProjectsStore.getState()
    act(() =>
      setPreferences({
        orchestration: { ...preferences.orchestration, turnedOff: ['codex', 'claude:haiku'] },
      }),
    )
    expect(screen.getByText('2 off')).toBeTruthy()
  })

  it('opens the tab that holds a searched setting', () => {
    const { rerender } = render(<OrchestrationPage settingTarget="orchestration-routing" />)
    expect(screen.getByRole('tab', { name: 'Routing' }).getAttribute('aria-selected')).toBe('true')

    rerender(<OrchestrationPage settingTarget="orchestrator-shortcuts" />)
    expect(screen.getByRole('tab', { name: 'Shortcuts' }).getAttribute('aria-selected')).toBe(
      'true',
    )

    rerender(<OrchestrationPage settingTarget={null} />)
    expect(screen.getByRole('tab', { name: 'Shortcuts' }).getAttribute('aria-selected')).toBe(
      'true',
    )
  })
})
