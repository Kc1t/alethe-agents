import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useBackgroundTabsStore } from '../../stores/backgroundTabsStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useUiStore } from '../../stores/uiStore'
import type * as notifications from '../platform/notifications'
import { registerSessionClaim, resetSessionClaimsForTests } from '../sessions/sessionDiscovery'
import type * as tauri from '../tauri'
import {
  endLaunch,
  launchFailed,
  launchStarted,
  messageForSpawn,
  startedWithMessage,
} from '../terminals/agentLaunches'
import type { SubTab } from '../types'
import { handleWorkspaceRequest } from '.'
import { FOLDER, loadedStore, projectOf, tabOf, terminalOf } from './testUtils'
import type { OpenTerminalRequest } from './types'

const mocks = vi.hoisted(() => ({
  screens: [] as string[],
  asking: vi.fn(async () => false),
  launcher: vi.fn<() => Promise<string | null>>(async () => '/bin/agent'),
  notify: vi.fn(async () => undefined),
  suspend: vi.fn(async () => true),
  kill: vi.fn(async () => undefined),
  exists: vi.fn(async () => false),
  codexTrusts: vi.fn<typeof tauri.codexTrustsFolder>(async () => true),
  written: [] as string[],
  write: vi.fn<typeof tauri.writePty>(async () => undefined),
}))
vi.mock('./screens', () => ({
  isAskingThePerson: mocks.asking,
  screenText: async () => mocks.screens.shift() ?? 'the screen\n',
  takesBracketedPaste: async () => true,
}))
vi.mock('../platform/notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof notifications>()),
  notifyWorkspaceControl: mocks.notify,
}))
vi.mock('../tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof tauri>()),
  cachedCliLauncher: mocks.launcher,
  codexTrustsFolder: mocks.codexTrusts,
  killPty: mocks.kill,
  ptyExists: mocks.exists,
  suspendPty: mocks.suspend,
  writePty: async (...args: Parameters<typeof tauri.writePty>) => {
    await mocks.write(...args)
    mocks.written.push(args[1])
  },
}))

const PTY = 'pty-1'
const store = () => useProjectsStore.getState()
const terminals = () => useTerminalsStore.getState()

const openRequest = (changes: Partial<OpenTerminalRequest> = {}): OpenTerminalRequest => ({
  kind: 'openTerminal',
  projectId: 'p1',
  agent: 'claude',
  message: null,
  title: null,
  model: null,
  gridId: null,
  ...changes,
})

/** Does what the pane of a new terminal does, once there is one. */
async function openAndStart(request: OpenTerminalRequest) {
  const answer = handleWorkspaceRequest(request)
  await vi.waitFor(() => expect(store().projects[0].terminals).toHaveLength(1))
  const terminal = store().projects[0].terminals[0]
  const [tab] = terminal.tabs
  const firstMessage = messageForSpawn(tab.id)
  launchStarted(tab.id)
  endLaunch(tab.id)
  expect(await answer).toBe(tab.id)
  return { terminal, tab, firstMessage }
}

function load(tab?: SubTab): void {
  useProjectsStore.setState(loadedStore(projectOf(tab ? [terminalOf(tab)] : [])))
}

const send = (message: string) =>
  handleWorkspaceRequest({ kind: 'send', terminalId: 'tab-1', message })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.asking.mockResolvedValue(false)
  mocks.launcher.mockResolvedValue('/bin/agent')
  mocks.exists.mockResolvedValue(false)
  mocks.suspend.mockResolvedValue(true)
  mocks.written.length = 0
  terminals().reset()
  useBackgroundTabsStore.setState({ tabs: [], shown: {} })
  resetSessionClaimsForTests()
  load()
})

afterEach(() => endLaunch('tab-1'))

it('changes nothing before the saved projects were read', async () => {
  useProjectsStore.setState({ hydrated: false })
  await expect(handleWorkspaceRequest({ kind: 'workspace' })).rejects.toThrow('still opening')
})

describe('opening a project or a grid', () => {
  const open = (folder: string, name: string | null = null) =>
    handleWorkspaceRequest({ kind: 'openProject', folder, name })

  it('uses the project that already has the folder, and brings back an archived one', async () => {
    useProjectsStore.setState(loadedStore(projectOf([], { archived: true })))
    expect(await open(`${FOLDER}/`)).toBe('p1')
    expect(store().projects[0].archived).toBeFalsy()
    expect(mocks.notify).not.toHaveBeenCalled()
  })

  it('knows a Windows folder whatever its case and separators', async () => {
    useProjectsStore.setState(loadedStore(projectOf([], { defaultCwd: 'C:\\Work\\Shop' })))
    expect(await open('c:/work/shop')).toBe('p1')
    const other = await open('D:\\Work\\Till')
    expect(store().projects.find((project) => project.id === other)?.name).toBe('Till')
  })

  it('adds a new one without showing it, and says so', async () => {
    const before = store().workspace
    const view = useUiStore.getState().activeView
    const id = await open('/work/till', 'Till')
    expect(store().projects.find((project) => project.id === id)).toMatchObject({
      name: 'Till',
      defaultCwd: '/work/till',
    })
    expect(store().workspace.containers).toEqual(before.containers)
    expect(store().workspace.activeTabId).toBe(before.activeTabId)
    expect(useUiStore.getState().activeView).toBe(view)
    expect(mocks.notify).toHaveBeenCalledTimes(1)
  })

  it('does not bring back a grid the person archived', async () => {
    const grids = [{ id: 'g1', name: 'Checkout', collapsed: false, archived: true }]
    useProjectsStore.setState(loadedStore(projectOf([], { grids })))
    const request = { kind: 'openGrid', projectId: 'p1', name: 'checkout' } as const
    await expect(handleWorkspaceRequest(request)).rejects.toThrow('archived grid')
    const id = await handleWorkspaceRequest({ ...request, name: 'Search' })
    expect(store().projects[0].grids?.at(-1)).toMatchObject({ id, name: 'Search' })
  })
})

describe('opening a terminal', () => {
  it('starts Claude with the message as an argument and saves no copy of it', async () => {
    const { terminal, tab, firstMessage } = await openAndStart(
      openRequest({ message: 'Fix the cart', title: 'Cart', model: 'opus' }),
    )
    expect(firstMessage).toBe('Fix the cart')
    expect(startedWithMessage(tab.id)).toBe(true)
    expect(terminal.name).toBe('Cart')
    expect(tab.extraArgs?.slice(-2)).toEqual(['--model', 'opus'])
    expect(tab.initialInput).toBeUndefined()
    expect(JSON.stringify(store().projects)).not.toContain('Fix the cart')
    expect(useBackgroundTabsStore.getState().tabs).toHaveLength(1)
    await vi.waitFor(() => expect(mocks.notify).toHaveBeenCalledTimes(1))
  })

  it('has the message typed for an agent that takes none when it starts', async () => {
    const request = openRequest({ agent: 'opencode', message: 'Fix the cart' })
    const { tab, firstMessage } = await openAndStart(request)
    expect(firstMessage).toBeUndefined()
    expect(tab.initialInput).toBe('Fix the cart')
  })

  describe('of Codex in a trusted folder', () => {
    const REVIEW = [
      '-c',
      "approval_policy='on-request'",
      '-c',
      "sandbox_mode='workspace-write'",
      '-c',
      "approvals_reviewer='auto_review'",
    ]
    const argsOf = async (changes: Partial<OpenTerminalRequest>, isUnrestricted = false) => {
      const { preferences, setPreferences } = store()
      const orchestration = { ...preferences.orchestration, trustedFolders: ['/work'] }
      setPreferences({ alwaysStartUnrestricted: isUnrestricted, orchestration })
      return (await openAndStart(openRequest(changes))).tab.extraArgs
    }

    it('lets Codex review its own approvals', async () => {
      expect(await argsOf({ agent: 'codex', model: 'gpt-6.1-sol' })).toEqual([
        ...REVIEW,
        '--model',
        'gpt-6.1-sol',
      ])
      expect(mocks.codexTrusts).toHaveBeenCalledWith(FOLDER, ['/work'])
    })

    it('leaves Claude and an unrestricted Codex as they were', async () => {
      expect(await argsOf({ agent: 'claude' })).toBeUndefined()
      load()
      expect(await argsOf({ agent: 'codex' }, true)).toHaveLength(1)
      expect(mocks.codexTrusts).not.toHaveBeenCalled()
    })

    it('keeps the approvals with the person everywhere else', async () => {
      mocks.codexTrusts.mockResolvedValueOnce(false)
      expect(await argsOf({ agent: 'codex' })).toBeUndefined()
      load()
      mocks.codexTrusts.mockRejectedValueOnce(new Error('no answer'))
      expect(await argsOf({ agent: 'codex' })).toBeUndefined()
    })
  })

  it('opens nothing when the agent is not installed or a shell is given a message', async () => {
    mocks.launcher.mockResolvedValue(null)
    await expect(handleWorkspaceRequest(openRequest())).rejects.toThrow(
      'claude was not found on this computer',
    )
    const shell = openRequest({ agent: 'shell', message: 'rm -rf .' })
    await expect(handleWorkspaceRequest(shell)).rejects.toThrow('a shell takes no message')
    expect(store().projects[0].terminals).toEqual([])
  })

  it('tells the agent why a terminal did not start', async () => {
    const answer = handleWorkspaceRequest(openRequest())
    await vi.waitFor(() => expect(store().projects[0].terminals).toHaveLength(1))
    launchFailed(store().projects[0].terminals[0].activeTabId, new Error('no such folder'))
    await expect(answer).rejects.toThrow('it did not start: no such folder')
    expect(mocks.notify).not.toHaveBeenCalled()
  })
})

describe('sending a message', () => {
  it('presses Enter once more when nothing changed on the screen', async () => {
    load(tabOf('tab-1', { ptyId: PTY }))
    terminals().registerPty(PTY)
    await send('Fix the cart')
    expect(mocks.written.slice(-2)).toEqual(['\r', '\r'])
  })

  it('types it into an agent that is idle and presses Enter', async () => {
    mocks.screens = ['> Fix the cart', 'Working']
    load(tabOf('tab-1', { ptyId: PTY }))
    terminals().registerPty(PTY)
    await send('Fix the cart')
    expect(mocks.written.join('')).toContain('Fix the cart')
    expect(mocks.written.at(-1)).toBe('\r')
    // Only the first piece can be refused: the rest belongs to a message already on the screen.
    expect(mocks.write.mock.calls.map(([, , byAgent]) => byAgent)).toEqual(['start', 'rest'])
  })

  it('tells the agent that the person left text there', async () => {
    load(tabOf('tab-1', { ptyId: PTY }))
    terminals().registerPty(PTY)
    mocks.write.mockRejectedValueOnce('the person left unsent text in that terminal')
    await expect(send('Fix the cart')).rejects.toBe('the person left unsent text in that terminal')
    expect(mocks.written).toEqual([])
  })

  it('never answers for the person or interrupts work', async () => {
    load(tabOf('tab-1', { ptyId: PTY }))
    terminals().registerPty(PTY)
    mocks.asking.mockResolvedValue(true)
    await expect(send('yes')).rejects.toThrow("waiting for the person's answer")

    mocks.asking.mockResolvedValue(false)
    terminals().setStatus(PTY, 'working')
    await expect(send('stop')).rejects.toThrow('started working meanwhile')
    expect(mocks.written).toEqual([])
  })

  it('starts a suspended conversation again with it, out of sight', async () => {
    load(tabOf('tab-1', { ptyId: PTY, sessionId: 'session-1' }))
    terminals().registerPty(PTY)
    terminals().markSuspended(PTY)
    const answer = send('Fix the cart')
    await vi.waitFor(() => expect(useBackgroundTabsStore.getState().tabs).toHaveLength(1))
    expect(messageForSpawn('tab-1')).toBe('Fix the cart')
    launchStarted('tab-1')
    await answer
    expect(mocks.written).toEqual([])
    expect(useBackgroundTabsStore.getState().tabs[0]).toMatchObject({ tabId: 'tab-1', run: 1 })
  })

  it('leaves alone a conversation open elsewhere, a terminal turned off and a shell', async () => {
    load(tabOf('tab-1', { sessionId: 'session-1' }))
    registerSessionClaim('claude', FOLDER, 'session-1', 'another-tab')
    await expect(send('hello')).rejects.toThrow('open in another terminal')

    const off = terminalOf(tabOf('tab-1'), { disabled: true })
    useProjectsStore.setState(loadedStore(projectOf([off])))
    await expect(send('hello')).rejects.toThrow('turned that terminal off')

    load(tabOf('tab-1', { type: 'shell', name: 'shell' }))
    await expect(send('ls')).rejects.toThrow('that is a shell')
    await expect(
      handleWorkspaceRequest({ kind: 'send', terminalId: 'gone', message: 'x' }),
    ).rejects.toThrow('unknown terminal gone')
  })
})

describe('telling a planner that there is news', () => {
  const wake = (plannerId = 'tab-1') =>
    handleWorkspaceRequest({ kind: 'wake', plannerId, notice: 'News' })

  it('types the notice into one that is idle, without a notification', async () => {
    load(tabOf('tab-1', { ptyId: PTY }))
    terminals().registerPty(PTY)
    expect(await wake()).toBe(true)
    expect(mocks.written.join('')).toContain('News')
    expect(mocks.written.at(-1)).toBe('\r')
    expect(mocks.notify).not.toHaveBeenCalled()
  })

  it('leaves alone one that works, asks, is being typed in or is a shell', async () => {
    load(tabOf('tab-1', { ptyId: PTY }))
    terminals().registerPty(PTY)
    mocks.asking.mockResolvedValueOnce(true)
    expect(await wake()).toBe(false)
    mocks.write.mockRejectedValueOnce('the person left unsent text in that terminal')
    expect(await wake()).toBe(false)
    terminals().setStatus(PTY, 'working')
    expect(await wake()).toBe(false)

    load(tabOf('tab-1', { ptyId: PTY, type: 'shell' }))
    terminals().setStatus(PTY, 'waiting')
    expect(await wake()).toBe(false)
    expect(mocks.written).toEqual([])
  })

  it('never starts one that is not running', async () => {
    load(tabOf('tab-1', { ptyId: PTY, sessionId: 'session-1' }))
    expect(await wake()).toBe(false)
    terminals().registerPty(PTY)
    terminals().markSuspended(PTY)
    expect(await wake()).toBe(false)
    expect(await wake('gone')).toBe(false)
    expect(mocks.written).toEqual([])
    expect(useBackgroundTabsStore.getState().tabs).toEqual([])
  })

  it('counts a notice that broke off halfway as told', async () => {
    load(tabOf('tab-1', { ptyId: PTY }))
    terminals().registerPty(PTY)
    mocks.write.mockResolvedValueOnce(undefined).mockRejectedValueOnce('gone')
    expect(await wake()).toBe(true)
  })
})

it('resumes only what is not running, and first ends a process that is left over', async () => {
  load(tabOf('tab-1', { ptyId: PTY }))
  terminals().registerPty(PTY)
  const resume = () => handleWorkspaceRequest({ kind: 'resume', terminalId: 'tab-1' })
  await resume()
  expect(useBackgroundTabsStore.getState().tabs).toEqual([])

  terminals().markExited(PTY)
  mocks.exists.mockResolvedValue(true)
  const answer = resume()
  await vi.waitFor(() => expect(useBackgroundTabsStore.getState().tabs).toHaveLength(1))
  expect(mocks.kill).toHaveBeenCalledWith(PTY)
  launchStarted('tab-1')
  await answer
})

it('suspends the ones still idle and names those that did stop', async () => {
  const ids = ['idle', 'busy', 'stuck']
  const panes = ids.map((id) => terminalOf(tabOf(id, { ptyId: `pty-${id}` })))
  useProjectsStore.setState(loadedStore(projectOf(panes)))
  for (const id of ids) terminals().registerPty(`pty-${id}`)
  terminals().setStatus('pty-busy', 'working')
  mocks.suspend.mockResolvedValueOnce(true).mockResolvedValueOnce(false)

  const done = await handleWorkspaceRequest({ kind: 'suspend', terminalIds: ids })

  expect(done).toEqual(['idle'])
  expect(mocks.suspend).not.toHaveBeenCalledWith('pty-busy')
  expect(terminals().byPtyId['pty-idle'].parked).toBe(true)
  expect(terminals().byPtyId['pty-stuck'].parked).toBe(false)
})

it('reads the screen of a terminal that has one', async () => {
  load(tabOf('tab-1', { ptyId: PTY }))
  const read = () => handleWorkspaceRequest({ kind: 'screen', terminalId: 'tab-1' })
  expect(await read()).toBeNull()
  terminals().registerPty(PTY)
  expect(await read()).toBe('the screen')
})
