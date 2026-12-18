import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_PREFERENCES, EMPTY_PROJECTS_FILE, type ProjectsFile } from '../lib/types'
import { useProjectsStore } from './projectsStore'
import { migrate, normalizePreferences } from './projectsStore.migrations'

vi.mock('../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const store = () => useProjectsStore.getState()
const project = (id: string) => store().projects.find((item) => item.id === id)!
const paneIds = (projectId: string) =>
  store().workspace.containers.find((container) => container.projectId === projectId)?.paneIds ?? []

function planner() {
  const p = store().createProject({ name: 'App' })
  const terminal = store().createTerminal(p.id, {
    name: 'Planner',
    cwd: 'C:\\repo',
    firstTab: { type: 'claude', cwd: 'C:\\repo' },
  })
  return { projectId: p.id, terminal }
}

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
})

describe('createWorkerPane', () => {
  it('adds a worker pane bound to its job beside the planner', () => {
    const { projectId, terminal } = planner()

    const pane = store().createWorkerPane(projectId, 'job-07', 'C:\\repo', {
      plannerTerminalId: terminal.id,
    })

    expect(pane).toMatchObject({
      kind: 'worker',
      workerJobId: 'job-07',
      workerPlannerId: terminal.id,
      tabs: [],
    })
    expect(project(projectId).terminals.map((item) => item.id)).toContain(pane.id)
    expect(paneIds(projectId)).toEqual([terminal.id, pane.id])
  })

  it('returns the existing pane instead of opening a second one for the same job', () => {
    const { projectId } = planner()

    const first = store().createWorkerPane(projectId, 'job-07', 'C:\\repo')
    const second = store().createWorkerPane(projectId, 'job-07', 'C:\\repo')

    expect(second.id).toBe(first.id)
    expect(project(projectId).terminals.filter((item) => item.kind === 'worker')).toHaveLength(1)
  })

  it('leaves the store alone for a project that does not exist', () => {
    store().createWorkerPane('missing', 'job-01', 'C:\\repo')

    expect(store().projects).toEqual([])
    expect(store().workspace.containers).toEqual([])
  })
})

describe('worker panes across a restart', () => {
  it('are dropped on load, along with every place that pointed at them', () => {
    const { projectId, terminal } = planner()
    const board = store().createOrchestratorPane(projectId, 'C:\\repo')
    store().groupPanes(projectId, [terminal.id, board.id], { kind: 'orchestration' })
    const worker = store().createWorkerPane(projectId, 'job-01', 'C:\\repo', {
      plannerTerminalId: terminal.id,
    })
    const saved = JSON.parse(
      JSON.stringify({
        ...EMPTY_PROJECTS_FILE,
        projects: store().projects,
        workspace: store().workspace,
        activeProjectId: projectId,
      }),
    ) as ProjectsFile

    const loaded = migrate(saved)

    const loadedProject = loaded.projects.find((item) => item.id === projectId)!
    expect(loadedProject.terminals.some((item) => item.kind === 'worker')).toBe(false)
    expect(loadedProject.terminals.map((item) => item.id)).toEqual([terminal.id, board.id])
    expect(loadedProject.paneGroups).toEqual([
      expect.objectContaining({ paneIds: [terminal.id, board.id], kind: 'orchestration' }),
    ])
    expect(loaded.workspace.containers.flatMap((item) => item.paneIds)).not.toContain(worker.id)
  })
})

describe('workersOnScreen preference', () => {
  it('starts off, is backfilled for files saved before it existed, and keeps a saved choice', () => {
    expect(DEFAULT_PREFERENCES.workersOnScreen).toBe(false)
    expect(normalizePreferences({}).workersOnScreen).toBe(false)
    expect(
      normalizePreferences({ ...DEFAULT_PREFERENCES, workersOnScreen: 'yes' as never })
        .workersOnScreen,
    ).toBe(false)
    expect(
      normalizePreferences({ ...DEFAULT_PREFERENCES, workersOnScreen: true }).workersOnScreen,
    ).toBe(true)
  })

  it('is never handed to the orchestrator core with the orchestration settings', () => {
    const preferences = normalizePreferences({ ...DEFAULT_PREFERENCES, workersOnScreen: true })

    expect(preferences.orchestration).not.toHaveProperty('workersOnScreen')
  })
})
