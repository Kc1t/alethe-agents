import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const tauri = vi.hoisted(() => ({
  findCliLauncher: vi.fn(async (_command: string): Promise<string | null> => null),
  agentCliVersion: vi.fn(async () => null),
  homeDirectory: vi.fn(async () => '/Users/ana'),
  mcpScan: vi.fn(async (): Promise<unknown[]> => []),
  skillsScan: vi.fn(async (): Promise<unknown[]> => []),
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
