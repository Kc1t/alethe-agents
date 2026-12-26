import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import type { RemoteV2CreateSessionEvent } from '../tauri'
import { ptyExists, saveProjectsFile, worktreeProvision } from '../tauri'
import { EMPTY_PROJECTS_FILE } from '../types'
import { createRemoteV2Session, openRemoteV2Session } from './remoteV2Sessions'

vi.mock('../tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../tauri')>()),
  saveProjectsFile: vi.fn(async () => undefined),
  ptyExists: vi.fn(async () => false),
  gitInit: vi.fn(async () => ''),
  worktreeProvision: vi.fn(async (_repo: string, agentId: string) => ({
    agentId,
    path: `/work/site/.worktrees/${agentId}`,
    branch: `alethe/${agentId}`,
    mode: 'gitWorktree' as const,
    createdAt: 1,
  })),
}))
vi.mock('../terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const RESTART_EVENT = 'alethe:terminal-restart-request'

function request(projectId: string): RemoteV2CreateSessionEvent {
  return {
    requestId: 7,
    projectId,
    agent: 'claude',
    task: '  Fix the failing test  ',
    extraArgs: ['--permission-mode', 'plan'],
    separateBranch: false,
    device: 'Pixel',
  }
}

function findTab(projectId: string, tabId: string) {
  const project = useProjectsStore.getState().projects.find((item) => item.id === projectId)
  const terminal = project?.terminals.find((item) => item.tabs.some((tab) => tab.id === tabId))
  return { terminal, tab: terminal?.tabs.find((tab) => tab.id === tabId) }
}

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: true })
  vi.mocked(saveProjectsFile).mockClear()
  vi.mocked(worktreeProvision).mockClear()
  vi.mocked(ptyExists).mockClear()
})

describe('createRemoteV2Session', () => {
  it('starts the agent in the project folder with the task as its first message', async () => {
    const project = useProjectsStore
      .getState()
      .createProject({ name: 'Site', defaultCwd: '/work/site' })
    vi.mocked(saveProjectsFile).mockClear()

    const tabId = await createRemoteV2Session(request(project.id))

    const { terminal, tab } = findTab(project.id, tabId)
    expect(tab?.type).toBe('claude')
    expect(tab?.initialInput).toBe('Fix the failing test')
    expect(tab?.extraArgs).toEqual(['--permission-mode', 'plan'])
    expect(terminal?.cwd).toBe('/work/site')
    expect(terminal?.worktreeAgentId).toBeUndefined()
    expect(worktreeProvision).not.toHaveBeenCalled()
    // The new tab is shown, so its terminal starts, and saved before the phone is answered.
    const { workspace } = useProjectsStore.getState()
    expect(workspace.tabs.some((item) => item.sourceId === terminal?.id)).toBe(true)
    expect(saveProjectsFile).toHaveBeenCalled()
  })

  it('works in a worktree of its own when the phone asks for a separate branch', async () => {
    const project = useProjectsStore
      .getState()
      .createProject({ name: 'Site', defaultCwd: '/work/site' })

    const tabId = await createRemoteV2Session({ ...request(project.id), separateBranch: true })

    const { terminal } = findTab(project.id, tabId)
    expect(worktreeProvision).toHaveBeenCalledTimes(1)
    expect(terminal?.worktreeAgentId).toBeTruthy()
    expect(terminal?.cwd).toBe(`/work/site/.worktrees/${terminal?.worktreeAgentId}`)
  })

  it('refuses a project that is gone or an agent that is turned off', async () => {
    await expect(createRemoteV2Session(request('gone'))).rejects.toThrow()

    const store = useProjectsStore.getState()
    const project = store.createProject({ name: 'Site', defaultCwd: '/work/site' })
    store.setPreferences({ enabledAgents: { ...store.preferences.enabledAgents, claude: false } })

    await expect(createRemoteV2Session(request(project.id))).rejects.toThrow()
    expect(useProjectsStore.getState().projects[0]?.terminals).toHaveLength(0)
  })
})

describe('openRemoteV2Session', () => {
  async function sessionWithPty(ptyId: string | null) {
    const project = useProjectsStore
      .getState()
      .createProject({ name: 'Site', defaultCwd: '/work/site' })
    const tabId = await createRemoteV2Session(request(project.id))
    const { terminal } = findTab(project.id, tabId)
    useProjectsStore.setState((state) => ({
      projects: state.projects.map((item) => ({
        ...item,
        terminals: item.terminals.map((pane) => ({
          ...pane,
          tabs: pane.tabs.map((tab) => (tab.id === tabId ? { ...tab, ptyId } : tab)),
        })),
      })),
    }))
    return { projectId: project.id, terminalId: terminal?.id ?? '', tabId }
  }

  const seen: string[] = []
  const record = (event: Event) => {
    seen.push((event as CustomEvent<{ terminalId: string }>).detail.terminalId)
  }
  beforeEach(() => {
    seen.length = 0
    window.addEventListener(RESTART_EVENT, record)
  })
  afterEach(() => window.removeEventListener(RESTART_EVENT, record))

  const now = (run: () => void): void => run()
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('restarts a tab whose terminal exited', async () => {
    const session = await sessionWithPty('pty-1')
    vi.mocked(ptyExists).mockResolvedValueOnce(false)

    expect(openRemoteV2Session(session, now)).toBe(true)
    await settle()

    expect(ptyExists).toHaveBeenCalledWith('pty-1')
    expect(seen).toContain(session.terminalId)
  })

  it('leaves a running terminal alone and ignores a tab that is gone', async () => {
    const session = await sessionWithPty('pty-2')
    vi.mocked(ptyExists).mockResolvedValueOnce(true)

    expect(openRemoteV2Session(session, now)).toBe(true)
    await settle()
    expect(seen).not.toContain(session.terminalId)

    expect(openRemoteV2Session({ ...session, tabId: 'gone' }, now)).toBe(false)
  })
})
