import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { OrchestratorJob, OrchestratorSnapshot } from '../lib/tauri/orchestrator'

const bridge = vi.hoisted(() => ({
  snapshot: null as unknown,
  push: undefined as ((snapshot: unknown) => void) | undefined,
}))

vi.mock('../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/tauri')>()),
  orchestratorJobs: vi.fn(async () => bridge.snapshot),
  listenOrchestratorJobs: vi.fn(async (handler: (snapshot: unknown) => void) => {
    bridge.push = handler
    return () => {}
  }),
}))
vi.mock('../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

import { EMPTY_PROJECTS_FILE } from '../lib/types'
import { useOrchestratorFeedStore } from '../stores/orchestratorFeedStore'
import { setProjectsReadOnly, useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'
import { useWorkersOnScreen } from './useWorkersOnScreen'

const store = () => useProjectsStore.getState()

const job = (id: string, patch: Partial<OrchestratorJob> = {}): OrchestratorJob => ({
  id,
  plannerId: 'planner-pty',
  agent: 'codex',
  runId: 'run-1',
  runLabel: null,
  rules: null,
  spec: 'Do the thing',
  cwd: 'C:\\app',
  status: 'running',
  threadId: null,
  outcome: null,
  seconds: 1,
  plan: [],
  tokens: null,
  costUsd: null,
  quota: null,
  routing: null,
  worktree: null,
  role: null,
  model: null,
  effort: null,
  readOnly: false,
  pendingApproval: null,
  hasDiff: false,
  summary: '',
  ...patch,
})

const snapshotOf = (...jobs: OrchestratorJob[]): OrchestratorSnapshot => ({
  jobs,
  planners: [],
  running: 0,
  queued: 0,
  concurrencyLimit: 4,
  shells: [],
  roles: [],
})

const workers = (projectId: string) =>
  store()
    .projects.find((project) => project.id === projectId)!
    .terminals.filter((terminal) => terminal.kind === 'worker')

const containerOf = (projectId: string) =>
  store().workspace.containers.find((container) => container.projectId === projectId)

function setup({ enabled = true } = {}) {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: true })
  // Both projects share the screen, so the second project's pane must join the open view
  store().setPreferences({ workersOnScreen: enabled, paneOpensInProjectTab: false })
  const app = store().createProject({ name: 'App' })
  const planner = store().createTerminal(app.id, {
    name: 'Planner',
    cwd: 'C:\\app',
    firstTab: { type: 'claude', cwd: 'C:\\app', ptyId: 'planner-pty' },
  })
  const board = store().createOrchestratorPane(app.id, 'C:\\app')
  store().groupPanes(app.id, [planner.id, board.id], { kind: 'orchestration' })
  const other = store().createProject({ name: 'Other' })
  store().createTerminal(other.id, {
    name: 'Shell',
    cwd: 'C:\\other',
    firstTab: { type: 'shell', cwd: 'C:\\other' },
  })
  return { appId: app.id, otherId: other.id, planner, board }
}

function showOnly(projectId: string) {
  useProjectsStore.setState((state) => ({
    activeProjectId: projectId,
    workspace: {
      ...state.workspace,
      containers: state.workspace.containers.filter((item) => item.projectId === projectId),
    },
  }))
}

async function start(jobs: OrchestratorJob[]) {
  bridge.snapshot = snapshotOf(...jobs)
  const view = renderHook(() => useWorkersOnScreen())
  await waitFor(() => expect(useOrchestratorFeedStore.getState().snapshot).not.toBeNull())
  await waitFor(() => expect(bridge.push).toBeDefined())
  return view
}

async function push(...jobs: OrchestratorJob[]) {
  await act(async () => {
    bridge.push?.(snapshotOf(...jobs))
  })
}

beforeAll(() => setProjectsReadOnly(true))

beforeEach(() => {
  useUiStore.setState({ activeView: 'workspace' })
})

afterEach(() => {
  cleanup()
  bridge.push = undefined
})

describe('useWorkersOnScreen', () => {
  it('opens a pane beside the planner for each new job, never for the ones already there', async () => {
    const { appId, planner } = setup()
    await start([job('job-01')])

    await push(job('job-01'), job('job-02'))

    expect(workers(appId).map((pane) => pane.workerJobId)).toEqual(['job-02'])
    expect(workers(appId)[0].workerPlannerId).toBe(planner.id)
    expect(containerOf(appId)?.paneIds).toEqual(
      expect.arrayContaining([planner.id, workers(appId)[0].id]),
    )

    await push(job('job-01'), job('job-02'))
    expect(workers(appId)).toHaveLength(1)
  })

  it("brings the planner's project on screen when another project is in view", async () => {
    const { appId, otherId, planner } = setup()
    showOnly(otherId)
    useUiStore.setState({ activeView: 'home' })
    await start([])

    await push(job('job-01'))

    expect(workers(appId)).toHaveLength(1)
    expect(workers(otherId)).toHaveLength(0)
    expect(store().workspace.containers.map((item) => item.projectId)).toEqual([appId])
    expect(containerOf(appId)?.paneIds).toEqual(
      expect.arrayContaining([planner.id, workers(appId)[0].id]),
    )
    expect(useUiStore.getState().activeView).toBe('workspace')
  })

  it('falls back to the active project for a job whose planner is not open', async () => {
    const { appId, otherId } = setup()
    showOnly(otherId)
    await start([])

    await push(job('job-01', { plannerId: 'gone-pty' }))

    expect(workers(otherId)).toHaveLength(1)
    expect(workers(appId)).toHaveLength(0)
  })

  it('closes the pane shortly after the planner releases its job', async () => {
    const { appId } = setup()
    await start([])
    await push(job('job-01'))
    expect(workers(appId)).toHaveLength(1)

    await push(job('job-01', { status: 'released' }))

    expect(workers(appId)).toHaveLength(1)
    await waitFor(() => expect(workers(appId)).toHaveLength(0), { timeout: 3_000 })
  })

  it('opens nothing while the mode is off, and ignores what was running when it turns on', async () => {
    const { appId } = setup({ enabled: false })
    await start([])

    await push(job('job-01'))
    expect(workers(appId)).toHaveLength(0)

    act(() => store().setPreferences({ workersOnScreen: true }))
    await push(job('job-01'), job('job-02'))
    expect(workers(appId).map((pane) => pane.workerJobId)).toEqual(['job-02'])

    act(() => store().setPreferences({ workersOnScreen: false }))
    await push(job('job-01'), job('job-02'), job('job-03'))
    expect(workers(appId).map((pane) => pane.workerJobId)).toEqual(['job-02'])
  })

  it('stops at eight worker panes per project', async () => {
    const { appId } = setup()
    await start([])

    await push(...Array.from({ length: 10 }, (_, index) => job(`job-${index + 1}`)))

    expect(workers(appId)).toHaveLength(8)
  })

  it('skips jobs that are already released or never ran in the orchestrator', async () => {
    const { appId } = setup()
    await start([])

    await push(job('job-01', { status: 'released' }), job('job-02', { native: true }))

    expect(workers(appId)).toHaveLength(0)
  })

  it('fills the screen with the planner and its workers, and hands the view back after', async () => {
    const { appId } = setup()
    expect(store().workspace.containers).toHaveLength(2)
    await start([])

    await push(job('job-01'))
    expect(store().preferences.fullscreenContainerId).toBe(appId)

    act(() => store().deleteTerminal(appId, workers(appId)[0].id))
    expect(store().preferences.fullscreenContainerId).toBeNull()
  })
})
