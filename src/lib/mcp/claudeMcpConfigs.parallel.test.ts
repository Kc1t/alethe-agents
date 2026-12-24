import { describe, expect, it, vi } from 'vitest'

const { gate, lookup, mocks } = vi.hoisted(() => {
  let open: () => void = () => undefined
  const opened = new Promise<void>((resolve) => (open = resolve))
  const gate = { opened, open: () => open(), started: [] as string[] }
  const lookup = (name: string, value: string | undefined, waits = false) =>
    vi.fn(async () => {
      gate.started.push(name)
      if (waits) await gate.opened
      if (value === 'fail') throw new Error(`${name} failed`)
      return value
    })
  return { gate, lookup, mocks: {} as Record<string, ReturnType<typeof vi.fn>> }
})
vi.mock('../../stores/projectsStore', () => ({
  useProjectsStore: {
    getState: () => ({
      projects: [],
      preferences: {
        enabledFeatures: { aiMemory: true, playwright: true, orchestrator: true },
        playwrightBrowserMode: 'shared',
        playwrightDedicatedHeadless: false,
      },
    }),
  },
}))
vi.mock('../tauri', () => ({
  graphifyEnsureGraph: vi.fn(async () => undefined),
  graphifyMcpConfigPath: (mocks.graphify = lookup('graphify', 'graphify.json', true)),
  aiMemoryDetect: vi.fn(async () => ({ installed: true })),
  aiMemoryMcpConfigPath: (mocks.aiMemory = lookup('aiMemory', 'fail')),
  playwrightMcpConfigPath: lookup('playwright', 'playwright.json'),
  orchestratorMcpConfigPath: lookup('orchestrator', 'orchestrator.json'),
  orchestrateCommandDir: lookup('command', 'C:/Alethe/claude-commands'),
  agentHooksSettingsPath: lookup('hooks', 'hooks.json'),
}))
vi.mock('../platform/wsl', () => ({ wslTargetFor: () => null, toWslGuestPath: (p: string) => p }))

import { claudeLaunchExtras } from './claudeMcpConfigs'

describe('claudeLaunchExtras', () => {
  it('starts every lookup without waiting on the others and keeps the path order', async () => {
    const pending = claudeLaunchExtras({ ptyId: 'pty-1', cwd: 'D:/repo', graphifyRepo: 'D:/repo' })
    await vi.waitFor(() =>
      expect(gate.started).toEqual(
        expect.arrayContaining([
          'graphify',
          'aiMemory',
          'playwright',
          'orchestrator',
          'command',
          'hooks',
        ]),
      ),
    )
    gate.open()
    // A failed lookup only drops its own path.
    expect(await pending).toEqual({
      mcpConfigPaths: ['graphify.json', 'playwright.json', 'orchestrator.json'],
      hooksSettingsPath: 'hooks.json',
      commandDir: 'C:/Alethe/claude-commands',
      orchestrator: true,
    })
  })
})
