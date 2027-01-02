import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const tauri = vi.hoisted(() => ({
  findCliLauncher: vi.fn(async (_command: string): Promise<string | null> => null),
  agentCliVersion: vi.fn(async () => null),
  homeDirectory: vi.fn(async () => '/Users/ana'),
  mcpScan: vi.fn(async (): Promise<unknown[]> => []),
  skillsScan: vi.fn(async (): Promise<unknown[]> => []),
  scanOtherApps: vi.fn(async (): Promise<unknown[]> => []),
  readProjectMarker: vi.fn(async () => null),
}))
const mcpSync = vi.hoisted(() => vi.fn(async () => [{ status: 'written', error: null }]))
const pickDirectory = vi.hoisted(() => vi.fn())
const openDemo = vi.hoisted(() => vi.fn(async () => undefined))
const openOwnFolder = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock('../../../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/tauri')>()),
  ...tauri,
}))
vi.mock('../../../lib/tauri/mcp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/tauri/mcp')>()),
  mcpSync,
}))
vi.mock('../../../lib/agents/agentVersions', () => ({
  latestVersionFor: vi.fn(async () => null),
  isOutdated: () => false,
}))
// The time zone of the computer that runs the tests must not pick the language.
vi.mock('../../../lib/i18n/systemLocale', () => ({ systemLocale: () => null }))
vi.mock('../../../lib/sync', () => ({ syncNow: vi.fn(async () => undefined) }))
vi.mock('../../../lib/platform/dialog', () => ({ pickDirectory }))
vi.mock('./openStarter', () => ({ openDemo, openOwnFolder }))

import { DEFAULT_PREFERENCES } from '../../../lib/types'
import { useProjectsStore } from '../../../stores/projectsStore'
import { OnboardingModal } from './OnboardingModal'

const preferences = () => useProjectsStore.getState().preferences
const click = (name: string | RegExp, role = 'button') =>
  fireEvent.click(screen.getByRole(role, { name }))

const server = (agent: string, name: string) => ({
  agent,
  managedByAlethe: false,
  server: { name, enabled: true, transport: { kind: 'stdio', command: 'x', args: [] } },
})
const snapshot = (agent: string, names: string[]) => ({
  agent,
  scope: 'global',
  installed: true,
  sources: [{ parseError: null, writable: true, exists: true }],
  servers: names.map((name) => server(agent, name)),
})

const found = (app: string, projects: unknown[], settings: Record<string, unknown> = {}) => ({
  app,
  projects,
  settings: {
    appearance: null,
    terminalTheme: null,
    terminalFont: null,
    defaultAgent: null,
    customShortcuts: 0,
    ...settings,
  },
})

function installed(...commands: string[]) {
  tauri.findCliLauncher.mockImplementation(async (command) =>
    commands.includes(command) ? `/bin/${command}` : null,
  )
}

async function openSetup() {
  render(<OnboardingModal />)
  fireEvent.click(await screen.findByRole('button', { name: 'Continue' }))
}

beforeEach(() => {
  installed()
  useProjectsStore.setState({
    hydrated: true,
    projects: [],
    preferences: { ...DEFAULT_PREFERENCES, onboardingDone: false },
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  tauri.mcpScan.mockImplementation(async () => [])
  tauri.scanOtherApps.mockImplementation(async () => [])
})

describe('OnboardingModal', () => {
  it('does not detect agent CLIs before the saved preferences load', async () => {
    useProjectsStore.setState({ hydrated: false })
    render(<OnboardingModal />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(tauri.findCliLauncher).not.toHaveBeenCalled()
  })

  it('does not detect agent CLIs once onboarding is done', async () => {
    useProjectsStore.setState({ preferences: { ...preferences(), onboardingDone: true } })
    render(<OnboardingModal />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(tauri.findCliLauncher).not.toHaveBeenCalled()
  })

  it('goes from the goals to the project, with a look over the choices before it', async () => {
    installed('claude', 'codex')
    pickDirectory.mockResolvedValue('/Users/ana/Developer/shop')
    render(<OnboardingModal />)
    await screen.findByRole('heading', { name: 'What matters most to you?' })

    click(/Spend less/, 'checkbox')
    click('Continue')
    await screen.findByRole('heading', { name: 'Found 2 agents here' })
    click('Use my folder')
    await screen.findByText('shop')
    screen.getByText('~/Developer')
    click('Continue')

    screen.getByRole('heading', { name: 'Welcome to Alethe' })
    screen.getByText('Spend less')
    screen.getByText('Codex')
    screen.getByText('shop')
    expect(preferences().onboardingDone).toBe(false)
    click('Open project')

    await waitFor(() =>
      expect(openOwnFolder).toHaveBeenCalledWith(
        '/Users/ana/Developer/shop',
        expect.objectContaining({ id: 'claude', label: 'Claude Code' }),
      ),
    )
    expect(preferences()).toMatchObject({ onboardingDone: true, displayName: 'ana' })
    expect(preferences().enabledFeatures.orchestrator).toBe(true)
    expect(preferences().orchestration.routing.preset).toBe('economy')
  })

  it('changes nothing but the end of the setup when it is skipped', async () => {
    render(<OnboardingModal />)
    fireEvent.click(await screen.findByRole('checkbox', { name: /Go faster/ }))
    click('Skip')
    await waitFor(() => expect(preferences().onboardingDone).toBe(true))
    expect(preferences().enabledFeatures).toEqual(DEFAULT_PREFERENCES.enabledFeatures)
    expect(preferences().orchestration).toEqual(DEFAULT_PREFERENCES.orchestration)
    expect(preferences().usageAccess).toEqual(DEFAULT_PREFERENCES.usageAccess)
  })

  it('changes no setting for someone who only wants to explore', async () => {
    installed('claude', 'codex')
    render(<OnboardingModal />)
    fireEvent.click(await screen.findByRole('checkbox', { name: /Spend less/ }))
    click(/Just explore/, 'checkbox')
    expect(screen.getByRole('checkbox', { name: /Spend less/ }).ariaChecked).not.toBe('true')
    click('Continue')
    await screen.findByRole('heading', { name: 'Found 2 agents here' })
    click('Continue')
    click('Start')
    await waitFor(() => expect(preferences().onboardingDone).toBe(true))
    expect(openDemo).toHaveBeenCalledTimes(1)
    expect(preferences().orchestration).toEqual(DEFAULT_PREFERENCES.orchestration)
  })

  it('does not ask anyone to sign in', async () => {
    render(<OnboardingModal />)
    await screen.findByRole('button', { name: 'Continue' })
    expect(screen.queryByRole('button', { name: /GitHub/ })).toBeNull()
  })

  it('offers the agents to install when there is none', async () => {
    await openSetup()
    await screen.findByRole('heading', { name: 'Install your first agent' })
    expect(screen.getAllByRole('button', { name: /Install/ }).length).toBeGreaterThan(3)
    click('Continue')
    screen.getByText('None installed yet')
    screen.getByRole('button', { name: 'Start' })
  })

  it('copies the MCP servers only to the agents that were kept', async () => {
    installed('claude', 'codex', 'opencode')
    tauri.mcpScan.mockResolvedValue([
      snapshot('claude', ['github']),
      snapshot('codex', []),
      snapshot('opencode', []),
    ])
    await openSetup()
    fireEvent.click(await screen.findByRole('checkbox', { name: /OpenCode/ }))
    await screen.findByRole('switch', { name: 'Same MCPs in all of them' })
    click('Continue')
    screen.getByText('The same in every agent')
    click('Start')
    await waitFor(() => expect(mcpSync).toHaveBeenCalledTimes(1))
    expect(mcpSync).toHaveBeenCalledWith('claude', ['codex'], 'global', null, 'github')
    expect(preferences().enabledAgents.opencode).toBe(false)
  })

  it('brings the projects of the apps left on, once per folder', async () => {
    const shop = { name: 'Shop', path: '/code/shop' }
    tauri.scanOtherApps.mockResolvedValue([
      found('orca', [shop, { name: 'Api', path: '/code/api' }]),
      found('t3', [shop]),
      found('maestri', [{ name: 'Canvas', path: '/code/canvas' }]),
    ])
    await openSetup()
    fireEvent.click(await screen.findByRole('switch', { name: 'Bring from Maestri' }))
    click('Bring and continue')
    click('Continue')
    screen.getByText('Orca (2), T3 Code (1)')
    expect(useProjectsStore.getState().projects).toEqual([])
    click('Start')
    await waitFor(() => expect(openDemo).toHaveBeenCalledTimes(1))
    const { projects } = useProjectsStore.getState()
    expect(projects.map(({ name, defaultCwd }) => `${name} ${defaultCwd}`).sort()).toEqual([
      'Api /code/api',
      'Shop /code/shop',
    ])
  })

  it('sees one Windows folder written in two ways as the same project', async () => {
    tauri.scanOtherApps.mockResolvedValue([
      found('orca', [{ name: 'Shop', path: 'D:\\Code\\Shop' }]),
      found('t3', [{ name: 'shop', path: 'd:/code/shop' }]),
    ])
    await openSetup()
    await screen.findByRole('switch', { name: 'Bring from Orca' })
    click('Bring and continue')
    click('Continue')
    click('Start')
    await waitFor(() => expect(openDemo).toHaveBeenCalledTimes(1))
    expect(useProjectsStore.getState().projects.map(({ name }) => name)).toEqual(['Shop'])
  })

  it('brings the look and the first agent, and says the shortcuts stay behind', async () => {
    installed('claude', 'codex')
    const look = { appearance: 'dark', terminalTheme: 'Dracula', terminalFont: 'Fira Code' }
    tauri.scanOtherApps.mockResolvedValue([
      found('orca', [], { ...look, defaultAgent: 'codex', customShortcuts: 2 }),
    ])
    await openSetup()
    await screen.findByText('2 of your own, not brought yet')
    click('Bring and continue')
    await screen.findByRole('checkbox', { name: /Codex/ })
    click('Continue')
    screen.getByText('Theme: Orca · Terminal: Dracula, Fira Code · First agent: Codex')
    click('Back')
    click('Codex', 'checkbox')
    click('Continue')
    screen.getByText('Theme: Orca · Terminal: Dracula, Fira Code')
    click('Back')
    click('Codex', 'checkbox')
    click('Continue')
    expect(preferences().uiTheme).toBe(DEFAULT_PREFERENCES.uiTheme)
    click('Start')
    await waitFor(() =>
      expect(openDemo).toHaveBeenCalledWith(expect.objectContaining({ id: 'codex' })),
    )
    expect(preferences()).toMatchObject({
      uiTheme: 'orca',
      terminalTheme: 'dracula',
      terminalFontFamily: 'Fira Code',
    })
  })

  it('has the step to bring things only when another app is found', async () => {
    await openSetup()
    await screen.findByRole('heading', { name: 'Install your first agent' })
    screen.getByRole('img', { name: 'Step 2 of 3' })
    cleanup()
    tauri.scanOtherApps.mockResolvedValue([found('orca', [{ name: 'Shop', path: '/code/shop' }])])
    await openSetup()
    await screen.findByRole('heading', { name: 'Bring your setup from Orca?' })
    screen.getByRole('img', { name: 'Step 2 of 4' })
    click('Bring from Orca', 'switch')
    click('Continue')
    await screen.findByRole('heading', { name: 'Install your first agent' })
    click('Continue')
    click('Start')
    await waitFor(() => expect(openDemo).toHaveBeenCalledTimes(1))
    expect(useProjectsStore.getState().projects).toEqual([])
  })

  it('brings nothing when the setup is skipped', async () => {
    tauri.scanOtherApps.mockResolvedValue([found('orca', [{ name: 'Shop', path: '/code/shop' }])])
    await openSetup()
    await screen.findByRole('switch', { name: 'Bring from Orca' })
    click('Back')
    click('Skip')
    await waitFor(() => expect(preferences().onboardingDone).toBe(true))
    expect(useProjectsStore.getState().projects).toEqual([])
  })

  it('does not touch any MCP file with the switch off', async () => {
    installed('claude', 'codex')
    tauri.mcpScan.mockResolvedValue([snapshot('claude', ['github']), snapshot('codex', [])])
    await openSetup()
    fireEvent.click(await screen.findByRole('switch', { name: 'Same MCPs in all of them' }))
    click('Continue')
    screen.getByText('Each agent keeps its own')
    click('Start')
    await waitFor(() => expect(preferences().onboardingDone).toBe(true))
    expect(openDemo).toHaveBeenCalledWith(expect.objectContaining({ id: 'claude' }))
    expect(mcpSync).not.toHaveBeenCalled()
  })
})
