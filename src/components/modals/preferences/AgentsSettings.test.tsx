import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { RuleSet } from '../../../lib/types'

const store = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const state = {
    projects: [] as { id: string; name: string; terminals: { cwd: string }[] }[],
    preferences: {
      language: 'en',
      orchestratorShortcuts: null as unknown,
      workerRuleSets: null as RuleSet[] | null,
      orchestration: { plannerInstructions: '' },
    },
    setPreferences: (patch: { workerRuleSets?: RuleSet[] | null }) => {
      state.preferences = { ...state.preferences, ...patch }
      for (const listener of listeners) listener()
    },
  }
  return {
    state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
})

const defaultRuleSets = vi.hoisted(() => vi.fn())

vi.mock('../../../stores/projectsStore', async () => {
  const react = await import('react')
  return {
    useProjectsStore: (selector: (state: typeof store.state) => unknown) =>
      react.useSyncExternalStore(
        store.subscribe,
        () => selector(store.state),
        () => selector(store.state),
      ),
  }
})

vi.mock('../../../stores/uiStore', () => ({
  useUiStore: (selector: (state: { pushToast: () => void }) => unknown) =>
    selector({ pushToast: vi.fn() }),
}))

vi.mock('../../../stores/schedulerStore', () => {
  const state = {
    tasks: [],
    loading: false,
    initListener: () => () => {},
    loadTasks: vi.fn(),
    tick: vi.fn(),
    cancel: vi.fn(),
  }
  return {
    useSchedulerStore: (selector: (s: typeof state) => unknown) => selector(state),
  }
})

vi.mock('../../../lib/tauri', () => ({
  getPlanningAutocommit: vi.fn(async () => false),
  getTelemetryMetrics: vi.fn(async () => ({})),
  getTelemetryTraces: vi.fn(async () => []),
  orchestratorDefaultRuleSets: defaultRuleSets,
  planningAuditHistory: vi.fn(async () => []),
  setPlanningAutocommit: vi.fn(async () => {}),
}))

import { AgentsSettings } from './orchestration/AgentsSettings'

const ours: RuleSet[] = [
  { id: 'general', name: 'General', text: 'general rules', when: '' },
  { id: 'backend', name: 'Backend', text: 'backend rules', when: 'APIs and databases.' },
]

let uuid = 0

beforeEach(() => {
  uuid = 0
  vi.stubGlobal('crypto', { randomUUID: () => `uuid-${++uuid}` })
  store.state.preferences = {
    language: 'en',
    orchestratorShortcuts: null,
    workerRuleSets: null,
    orchestration: { plannerInstructions: '' },
  }
  defaultRuleSets.mockReset()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const stored = () => store.state.preferences.workerRuleSets as RuleSet[]
const addButton = () => screen.getByRole('button', { name: 'New agent' })
const open = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }))

describe('agents when Alethe’s own could not be loaded', () => {
  it('says so instead of claiming the person chose to have none, and refuses to add one', async () => {
    // An empty editor here would be a lie: the core never received a list, so it is still serving
    // ours — and an agent added now would be stored as a list with no General in it at all.
    defaultRuleSets.mockRejectedValue(new Error('ipc down'))
    render(<AgentsSettings />)

    expect(await screen.findByText(/could not be loaded/i)).toBeInTheDocument()
    expect(screen.queryByText('No rules are sent with delegated work.')).not.toBeInTheDocument()
    expect(addButton()).toBeDisabled()
    expect(store.state.preferences.workerRuleSets).toBeNull()
  })

  it('offers a retry that brings the editor back without reopening Preferences', async () => {
    defaultRuleSets.mockRejectedValueOnce(new Error('ipc down')).mockResolvedValue(ours)
    render(<AgentsSettings />)

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))

    expect(await screen.findByRole('button', { name: 'Edit Backend' })).toBeInTheDocument()
    expect(addButton()).toBeEnabled()
  })

  it('leaves the editor fully usable when the person already has a list of their own', async () => {
    store.state.preferences.workerRuleSets = ours
    defaultRuleSets.mockRejectedValue(new Error('ipc down'))
    render(<AgentsSettings />)

    await waitFor(() => expect(addButton()).toBeEnabled())
    expect(screen.queryByText(/could not be loaded/i)).not.toBeInTheDocument()
  })
})

describe('agent names stay unique', () => {
  it('names a new agent so it never collides with an existing one, and opens it', async () => {
    store.state.preferences.workerRuleSets = ours
    defaultRuleSets.mockResolvedValue(ours)
    render(<AgentsSettings />)

    fireEvent.click(addButton())
    fireEvent.click(addButton())

    expect(stored().map((set) => set.name)).toEqual([
      'General',
      'Backend',
      'New agent',
      'New agent 2',
    ])
    expect(screen.getByRole('textbox', { name: 'Name of New agent 2' })).toBeInTheDocument()
  })

  it('refuses a duplicate name, restores the previous one and explains why', async () => {
    // The core's find_set returns the first match, so a second set under the same name could never
    // be delivered — it must not be storable in the first place.
    store.state.preferences.workerRuleSets = ours
    defaultRuleSets.mockResolvedValue(ours)
    render(<AgentsSettings />)

    open('Backend')
    const name = screen.getByRole('textbox', { name: 'Name of Backend' })
    fireEvent.change(name, { target: { value: 'general' } })
    expect(name).toHaveAttribute('aria-invalid', 'true')

    fireEvent.blur(name)

    expect(name).toHaveValue('Backend')
    expect(screen.getByText(/already taken/i)).toBeInTheDocument()
    expect(stored().map((set) => set.name)).toEqual(['General', 'Backend'])
  })

  it('commits a free name, including a re-cased version of its own', async () => {
    store.state.preferences.workerRuleSets = ours
    defaultRuleSets.mockResolvedValue(ours)
    render(<AgentsSettings />)

    open('Backend')
    const backend = screen.getByRole('textbox', { name: 'Name of Backend' })
    fireEvent.change(backend, { target: { value: 'BACKEND' } })
    expect(backend).not.toHaveAttribute('aria-invalid')
    fireEvent.blur(backend)
    expect(stored()[1].name).toBe('BACKEND')

    const renamed = screen.getByRole('textbox', { name: 'Name of BACKEND' })
    fireEvent.change(renamed, { target: { value: 'Infra' } })
    fireEvent.blur(renamed)
    expect(stored()[1].name).toBe('Infra')
  })
})

describe('what the planner reads', () => {
  it('saves when to use an agent and restores Alethe’s version of it', async () => {
    store.state.preferences.workerRuleSets = [ours[0], { ...ours[1], text: 'my rules', when: '' }]
    defaultRuleSets.mockResolvedValue(ours)
    render(<AgentsSettings />)

    expect(await screen.findByText('No “when to use” yet')).toBeInTheDocument()
    open('Backend')
    fireEvent.change(screen.getByRole('textbox', { name: 'When to use Backend' }), {
      target: { value: 'Server code.' },
    })
    expect(stored()[1].when).toBe('Server code.')

    fireEvent.click(screen.getByRole('button', { name: 'Restore default' }))
    expect(stored()[1]).toMatchObject({ text: 'backend rules', when: 'APIs and databases.' })
  })

  it('keeps General and lets no one remove it', async () => {
    defaultRuleSets.mockResolvedValue(ours)
    render(<AgentsSettings />)

    open(await screen.findByText('General').then(() => 'General'))
    expect(screen.queryByRole('textbox', { name: 'Name of General' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Instructions for General' })).toHaveValue(
      'general rules',
    )
  })
})
