import { afterEach, describe, expect, it, vi } from 'vitest'

import { orchestratorMcpConfigPath } from '../lib/tauri'
import type { ChatConversation } from '../lib/types'
import { chatMcpConfigs } from './chatStore.helpers'
import { useProjectsStore } from './projectsStore'

vi.mock('../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/tauri')>()),
  orchestratorMcpConfigPath: vi.fn(async () => '/tmp/alethe-mcp.json'),
}))

const initial = useProjectsStore.getState()
const setOrchestrator = (orchestrator: boolean) =>
  useProjectsStore.setState({
    preferences: {
      ...initial.preferences,
      enabledFeatures: { ...initial.preferences.enabledFeatures, orchestrator },
    },
  })
const chat = { id: 'c', agent: 'opencode', title: 'Fix it', cwd: '/repo' } as ChatConversation

afterEach(() => {
  useProjectsStore.setState(initial, true)
  vi.clearAllMocks()
})

describe('an OpenCode chat that can hand work to other agents', () => {
  it('is a planner like the ones of Claude and Codex', async () => {
    setOrchestrator(true)
    expect(await chatMcpConfigs(chat)).toEqual(['/tmp/alethe-mcp.json'])
    const planner = ['chat-c', 'Fix it', 'opencode', '/repo', false]
    expect(orchestratorMcpConfigPath).toHaveBeenCalledExactlyOnceWith(...planner)
  })

  it('starts without the tools when orchestration is off or not available', async () => {
    setOrchestrator(false)
    expect(await chatMcpConfigs(chat)).toEqual([])
    expect(orchestratorMcpConfigPath).not.toHaveBeenCalled()

    setOrchestrator(true)
    vi.mocked(orchestratorMcpConfigPath).mockRejectedValueOnce(new Error('no listener'))
    expect(await chatMcpConfigs(chat)).toEqual([])
  })
})
