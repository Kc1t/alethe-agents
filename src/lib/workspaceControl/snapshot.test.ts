import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import fixture from '../../../src-tauri/tests/fixtures/workspace-snapshot.json'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useUiStore } from '../../stores/uiStore'
import type * as visibility from '../pty/ptyVisibility'
import type * as tauri from '../tauri'
import { endLaunch, expectLaunch, launchStarted } from '../terminals/agentLaunches'
import { workspaceSnapshot } from './snapshot'
import { FOLDER, loadedStore, projectOf, tabOf, terminalOf } from './testUtils'
import type { ControlledTerminal } from './types'

const mocks = vi.hoisted(() => ({
  asking: vi.fn(async () => false),
  exists: vi.fn(async () => false),
  onScreen: new Set<string>(),
  title: vi.fn<() => Promise<string | null>>(async () => null),
}))
vi.mock('./screens', () => ({ isAskingThePerson: mocks.asking }))
vi.mock('../pty/ptyVisibility', async (importOriginal) => ({
  ...(await importOriginal<typeof visibility>()),
  computeVisibleFocusedPtyIds: () => ({
    visible: new Set(),
    onScreen: mocks.onScreen,
    focused: null,
  }),
}))
vi.mock('../tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof tauri>()),
  ptyExists: mocks.exists,
  getClaudeSessionTitle: mocks.title,
}))

const NOW = Date.parse('2026-01-02T03:04:05.678Z')
const PTY = 'pty-1'

/** A process that started `age` seconds ago and last printed `quiet` seconds ago. */
function run(age: number, quiet: number, status: 'waiting' | 'working' = 'waiting'): void {
  useTerminalsStore.getState().reset()
  vi.setSystemTime(NOW - age * 1000)
  useTerminalsStore.getState().registerPty(PTY)
  vi.setSystemTime(NOW - quiet * 1000)
  if (status === 'working') useTerminalsStore.getState().setStatus(PTY, 'working')
  useTerminalsStore.getState().recordIo(PTY)
  vi.setSystemTime(NOW)
}

async function onlyTerminal(tab = tabOf('tab-1', { ptyId: PTY })): Promise<ControlledTerminal> {
  useProjectsStore.setState(loadedStore(projectOf([terminalOf(tab)])))
  const [project] = (await workspaceSnapshot()).projects
  return project.terminals[0]
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  vi.clearAllMocks()
  mocks.asking.mockResolvedValue(false)
  mocks.exists.mockResolvedValue(false)
  mocks.onScreen.clear()
  useTerminalsStore.getState().reset()
})

afterEach(() => {
  endLaunch('tab-1')
  vi.useRealTimers()
})

describe('what agents are told about the workspace', () => {
  it('has the shape the orchestrator reads', async () => {
    const tab = tabOf('tab-1', { name: 'API', ptyId: PTY, sessionId: 'session-1' })
    const grids = [
      { id: 'default', name: 'Default', collapsed: false },
      { id: 'g1', name: 'Checkout', collapsed: false },
    ]
    const project = projectOf([terminalOf(tab, { gridId: 'g1' })], {
      description: 'Cart done, coupons next.',
      describedAt: NOW,
      grids,
    })
    useProjectsStore.setState(loadedStore(project))
    run(600, 12)
    mocks.asking.mockResolvedValue(true)
    mocks.onScreen.add(PTY)

    const snapshot = await workspaceSnapshot()

    expect(snapshot.projects).toEqual(fixture.projects)
    expect(snapshot.agents).toEqual(expect.arrayContaining(fixture.agents))
  })

  it('leaves out archived projects and grids, and panes that run nothing', async () => {
    const mine = terminalOf(tabOf('mine'))
    const board = terminalOf(tabOf('board'), { kind: 'board' })
    const archived = terminalOf(tabOf('old'), { gridId: 'g2' })
    const grids = [
      { id: 'default', name: 'Default', collapsed: false },
      { id: 'g2', name: 'Old', collapsed: false, archived: true },
    ]
    useProjectsStore.setState(
      loadedStore(
        projectOf([mine, board, archived], { grids }),
        projectOf([], { id: 'p2', archived: true }),
      ),
    )
    const { projects } = await workspaceSnapshot()
    expect(projects.map((project) => project.id)).toEqual(['p1'])
    expect(projects[0].grids).toEqual([])
    expect(projects[0].terminals.map((terminal) => terminal.id)).toEqual(['mine'])
  })

  it('tells one that works from one that waits, is done or was never read', async () => {
    run(600, 1, 'working')
    expect(await onlyTerminal()).toMatchObject({ state: 'running', activity: 'working' })
    // The screen of one that is printing is not read every time.
    expect(mocks.asking).toHaveBeenLastCalledWith(expect.any(String), 5_000)

    run(600, 60)
    expect(await onlyTerminal()).toMatchObject({ activity: 'idle', quietSeconds: 60 })
    const unread = tabOf('tab-1', { ptyId: PTY, completionUnread: true })
    expect(await onlyTerminal(unread)).toMatchObject({ activity: 'done' })
  })

  it('knows one that waits at a question while something on its screen blinks', async () => {
    run(100, 0, 'working')
    mocks.asking.mockResolvedValue(true)
    expect(await onlyTerminal()).toMatchObject({ activity: 'needs_input' })
  })

  it('knows one that was suspended, ended or never started', async () => {
    expect(await onlyTerminal()).toMatchObject({ state: 'stopped', cwd: FOLDER })
    run(600, 60)
    useTerminalsStore.getState().markSuspended(PTY)
    expect(await onlyTerminal()).toMatchObject({ state: 'suspended' })
    useTerminalsStore.getState().registerPty(PTY)
    useTerminalsStore.getState().markExited(PTY)
    expect((await onlyTerminal()).state).toBe('exited')
  })

  it('finds a process this window forgot after a reload', async () => {
    mocks.exists.mockResolvedValue(true)
    expect(await onlyTerminal()).toMatchObject({ state: 'running', plannerId: PTY })
  })

  it('says a message is pending until the agent begins to work on it', async () => {
    const tab = tabOf('tab-1', { ptyId: PTY })
    expectLaunch('tab-1', { firstMessage: 'Fix the cart' })
    expect(await onlyTerminal(tab)).toMatchObject({ activity: 'starting', hasPendingMessage: true })

    run(5, 1)
    launchStarted('tab-1')
    expect(await onlyTerminal(tab)).toMatchObject({ activity: 'starting', hasPendingMessage: true })

    vi.setSystemTime(NOW + 1_000)
    useTerminalsStore.getState().setStatus(PTY, 'working')
    expect(await onlyTerminal(tab)).toMatchObject({ activity: 'working', hasPendingMessage: false })
  })

  it('names a terminal by its conversation unless the person named it', async () => {
    mocks.title.mockResolvedValue('Coupon rules')
    const session = { sessionId: 'session-title', ptyId: PTY }
    expect((await onlyTerminal(tabOf('tab-1', session))).title).toBe('Coupon rules')
    expect((await onlyTerminal(tabOf('tab-1', { ...session, name: 'API' }))).title).toBe('API')
  })

  it('says which terminal the person is typing in', async () => {
    run(600, 60)
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    useUiStore.setState({
      activeView: 'workspace',
      activeTerminal: { projectId: 'p1', terminalId: 'pane-tab-1' },
    })
    expect((await onlyTerminal()).isInUse).toBe(true)
    useUiStore.setState({ activeTerminal: null })
    expect((await onlyTerminal()).isInUse).toBe(false)
  })
})
