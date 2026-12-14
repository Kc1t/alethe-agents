import { beforeEach, describe, expect, it, vi } from 'vitest'

import { TERMINAL_USAGE_REFRESH_MS } from '../lib/terminals/terminalUsage'
import { EMPTY_PROJECTS_FILE } from '../lib/types'
import { useProjectsStore } from './projectsStore'

vi.mock('../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const store = () => useProjectsStore.getState()

function setup() {
  const project = store().createProject({ name: 'App' })
  const make = (name: string) =>
    store().createTerminal(project.id, {
      name,
      cwd: '/repo',
      firstTab: { type: 'shell', cwd: '/repo' },
    })
  return { projectId: project.id, first: make('first'), second: make('second') }
}

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  vi.useRealTimers()
})

// A pointer-down in a pane marks it used. Repeating that on the pane already in use must not
// rewrite `projects`, which re-renders the workspace and schedules a projects.json save.
describe('markTerminalUsed', () => {
  it('leaves projects untouched for repeated clicks on the most recent pane', () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const { projectId, first } = setup()
    vi.setSystemTime(1_000_500)
    store().markTerminalUsed(projectId, first.id)
    const projects = store().projects

    vi.setSystemTime(1_000_500 + TERMINAL_USAGE_REFRESH_MS - 1)
    store().markTerminalUsed(projectId, first.id)

    expect(store().projects).toBe(projects)
  })

  it('touches the pane again once another pane was used in between', () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const { projectId, first, second } = setup()
    store().markTerminalUsed(projectId, first.id)
    vi.setSystemTime(1_001_000)
    store().markTerminalUsed(projectId, second.id)
    vi.setSystemTime(1_002_000)
    store().markTerminalUsed(projectId, first.id)

    const used = store().projects[0].terminals.find((terminal) => terminal.id === first.id)
    expect(used?.lastUsedAt).toBe(1_002_000)
  })

  it('refreshes the mark once the refresh window has passed', () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const { projectId, first } = setup()
    store().markTerminalUsed(projectId, first.id)
    vi.setSystemTime(1_000_000 + TERMINAL_USAGE_REFRESH_MS)
    store().markTerminalUsed(projectId, first.id)

    const used = store().projects[0].terminals.find((terminal) => terminal.id === first.id)
    expect(used?.lastUsedAt).toBe(1_000_000 + TERMINAL_USAGE_REFRESH_MS)
  })
})
