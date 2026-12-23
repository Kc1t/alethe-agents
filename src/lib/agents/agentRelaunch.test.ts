import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { hasOrchestratorTools, recordClaudeLaunch } from '../mcp/claudeMcpConfigs'
import { claudeSessionExists, restartPty } from '../tauri'
import { relaunchAgentPty } from './agentRelaunch'

vi.mock('../tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../tauri')>()),
  agentHooksSettingsPath: vi.fn(async () => 'C:\\Temp\\hooks.json'),
  claudeSessionExists: vi.fn(async () => true),
  restartPty: vi.fn(async ({ id }: { id: string }) => ({ id })),
  orchestratorMcpConfigPath: vi.fn(async () => 'C:\\Temp\\orchestrator-mcp.json'),
  playwrightMcpConfigPath: vi.fn(async () => 'C:\\Temp\\playwright-mcp.json'),
  aiMemoryDetect: vi.fn(async () => ({ installed: false })),
  agentHooksEndpoint: vi.fn(async () => 'http://127.0.0.1:4100'),
  agentHooksToken: vi.fn(async () => 'tok'),
}))

beforeEach(() => {
  vi.mocked(restartPty).mockClear()
  recordClaudeLaunch('pty-1', false)
  const { preferences } = useProjectsStore.getState()
  useProjectsStore.setState({
    preferences: {
      ...preferences,
      enabledFeatures: { ...preferences.enabledFeatures, orchestrator: true },
    },
  })
})

// Every relaunch of a Claude pane keeps its MCP servers and hooks, and only a launch that went
// through counts as the pane having the orchestrator tools (#248).
describe('relaunchAgentPty', () => {
  it('relaunches Claude with its MCP servers and hooks and records the tools', async () => {
    await relaunchAgentPty({ ptyId: 'pty-1', agent: 'claude', cwd: 'C:\\repo' })

    const args = vi.mocked(restartPty).mock.calls[0][0].extraArgs ?? []
    expect(args).toEqual(
      expect.arrayContaining(['--mcp-config', 'C:\\Temp\\orchestrator-mcp.json']),
    )
    expect(args).toEqual(expect.arrayContaining(['--settings', 'C:\\Temp\\hooks.json']))
    expect(hasOrchestratorTools('pty-1')).toBe(true)
  })

  it('hands a Claude inside WSL its MCP servers and hooks in guest form', async () => {
    await relaunchAgentPty({
      ptyId: 'pty-1',
      agent: 'claude',
      cwd: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
    })

    const args = vi.mocked(restartPty).mock.calls[0][0].extraArgs ?? []
    expect(args).toEqual(
      expect.arrayContaining(['--mcp-config', '/mnt/c/Temp/orchestrator-mcp.json']),
    )
    expect(args).toEqual(expect.arrayContaining(['--settings', '/mnt/c/Temp/hooks.json']))
    expect(args.some((arg) => arg.includes('C:\\'))).toBe(false)
  })

  it('resumes a Claude conversation that is saved on disk', async () => {
    const launch = await relaunchAgentPty({
      ptyId: 'pty-1',
      agent: 'claude',
      sessionId: 'session-1',
      cwd: '/repo',
    })

    expect(launch.args.slice(0, 2)).toEqual(['--resume', 'session-1'])
  })

  it('starts a Claude conversation that was never saved over under the same id', async () => {
    vi.mocked(claudeSessionExists).mockResolvedValueOnce(false)

    const launch = await relaunchAgentPty({
      ptyId: 'pty-1',
      agent: 'claude',
      sessionId: 'session-1',
      cwd: '/repo',
    })

    expect(launch.args.slice(0, 2)).toEqual(['--session-id', 'session-1'])
    expect(launch.args).not.toContain('--resume')
    expect(launch.sessionId).toBe('session-1')
  })

  it('still resumes when the check for a saved conversation fails', async () => {
    vi.mocked(claudeSessionExists).mockRejectedValueOnce(new Error('unreadable'))

    const launch = await relaunchAgentPty({
      ptyId: 'pty-1',
      agent: 'claude',
      sessionId: 'session-1',
      cwd: '/repo',
    })

    expect(launch.args.slice(0, 2)).toEqual(['--resume', 'session-1'])
  })

  it('records nothing when the restart fails', async () => {
    vi.mocked(restartPty).mockRejectedValueOnce(new Error('spawn failed'))

    await expect(
      relaunchAgentPty({ ptyId: 'pty-1', agent: 'claude', cwd: 'C:\\repo' }),
    ).rejects.toThrow('spawn failed')

    expect(hasOrchestratorTools('pty-1')).toBe(false)
  })

  it('passes an OpenCode relaunch the bridge endpoint, but not inside WSL', async () => {
    const { preferences } = useProjectsStore.getState()
    useProjectsStore.setState({
      preferences: {
        ...preferences,
        enabledFeatures: { ...preferences.enabledFeatures, wsl: true },
      },
    })

    await relaunchAgentPty({ ptyId: 'pty-1', agent: 'opencode', cwd: 'C:\\repo' })
    expect(vi.mocked(restartPty).mock.calls[0][0].env).toMatchObject({
      ALETHE_BRIDGE_ENDPOINT: 'http://127.0.0.1:4100',
      ALETHE_BRIDGE_TOKEN: 'tok',
    })

    await relaunchAgentPty({
      ptyId: 'pty-1',
      agent: 'opencode',
      cwd: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
    })
    const env = vi.mocked(restartPty).mock.calls[1][0].env ?? {}
    expect(env).not.toHaveProperty('ALETHE_BRIDGE_ENDPOINT')
    expect(env).not.toHaveProperty('ALETHE_BRIDGE_TOKEN')
  })
})
