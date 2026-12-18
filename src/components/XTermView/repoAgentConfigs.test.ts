import { beforeEach, describe, expect, it, vi } from 'vitest'

const { state, step, mocks } = vi.hoisted(() => {
  const state = {
    features: { aiMemory: true, orchestrator: true } as Record<string, boolean>,
    calls: [] as string[],
    installed: true,
  }
  const step = (name: string) =>
    vi.fn(async () => {
      state.calls.push(`${name}:start`)
      await Promise.resolve()
      state.calls.push(`${name}:end`)
    })
  return { state, step, mocks: {} as Record<string, ReturnType<typeof vi.fn>> }
})
vi.mock('../../stores/projectsStore', () => ({
  useProjectsStore: {
    getState: () => ({ projects: [], preferences: { enabledFeatures: state.features } }),
  },
}))
vi.mock('../../lib/tauri', () => {
  const tracked = (name: string) => (mocks[name] = step(name))
  return {
    aiMemoryDetect: (mocks.aiMemoryDetect = vi.fn(async () => {
      state.calls.push('detect:start')
      await Promise.resolve()
      state.calls.push('detect:end')
      return { installed: state.installed }
    })),
    aiMemoryCodexConfigWrite: tracked('aiMemoryCodex'),
    aiMemoryOpenCodeConfigWrite: tracked('aiMemoryOpenCode'),
    codexHooksConfigWrite: tracked('codexHooks'),
    codexMcpConfigWrite: tracked('codexMcp'),
    graphifyCodexConfigWrite: tracked('graphifyCodex'),
    graphifyOpenCodeConfigWrite: tracked('graphifyOpenCode'),
    graphifyEnsureGraph: vi.fn(async () => undefined),
  }
})

import { writeRepoAgentConfigs } from './repoAgentConfigs'

const base = {
  cwd: 'D:/repo',
  ptyId: 'pty-1',
  graphifyRepo: 'D:/repo',
  inWsl: false,
  isDisposed: () => false,
  onAiMemoryMissing: vi.fn(),
}

beforeEach(() => {
  state.calls = []
  state.installed = true
  state.features = { aiMemory: true, orchestrator: true }
  vi.clearAllMocks()
})

describe('writeRepoAgentConfigs', () => {
  it('detects ai-memory alongside the first write but keeps the writes one after another', async () => {
    expect(await writeRepoAgentConfigs({ ...base, command: 'codex' })).toBe(true)
    expect(state.calls.indexOf('detect:start')).toBeLessThan(
      state.calls.indexOf('graphifyCodex:end'),
    )
    const writes = state.calls.filter((call) => !call.startsWith('detect'))
    expect(writes).toEqual([
      'graphifyCodex:start',
      'graphifyCodex:end',
      'aiMemoryCodex:start',
      'aiMemoryCodex:end',
      'codexHooks:start',
      'codexHooks:end',
      'codexMcp:start',
      'codexMcp:end',
    ])
  })

  it('warns when ai-memory is missing and skips the orchestrator files for OpenCode', async () => {
    state.installed = false
    await writeRepoAgentConfigs({ ...base, command: 'opencode' })
    expect(base.onAiMemoryMissing).toHaveBeenCalledTimes(1)
    expect(mocks.aiMemoryOpenCode).not.toHaveBeenCalled()
    expect(mocks.codexHooks).not.toHaveBeenCalled()
    expect(mocks.graphifyOpenCode).toHaveBeenCalledWith('D:/repo')
  })

  it('stops once the pane is disposed', async () => {
    expect(await writeRepoAgentConfigs({ ...base, command: 'codex', isDisposed: () => true })).toBe(
      false,
    )
    expect(mocks.aiMemoryCodex).not.toHaveBeenCalled()
  })

  it('writes nothing for other agents and skips Windows-side tools inside WSL', async () => {
    expect(await writeRepoAgentConfigs({ ...base, command: 'claude' })).toBe(true)
    expect(state.calls).toEqual([])
    await writeRepoAgentConfigs({ ...base, command: 'codex', inWsl: true })
    expect(mocks.aiMemoryDetect).not.toHaveBeenCalled()
    expect(mocks.graphifyCodex).not.toHaveBeenCalled()
    expect(mocks.codexHooks).toHaveBeenCalled()
  })
})
