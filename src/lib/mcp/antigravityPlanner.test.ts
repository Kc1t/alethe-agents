import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { orchestratorAntigravityDir } from '../tauri'
import { antigravityPlannerArgs } from './antigravityPlanner'

vi.mock('../tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../tauri')>()),
  orchestratorAntigravityDir: vi.fn(async () => 'C:\\Temp\\alethe-antigravity'),
}))

function setFeatures(orchestrator: boolean) {
  const { preferences } = useProjectsStore.getState()
  useProjectsStore.setState({
    preferences: {
      ...preferences,
      enabledFeatures: { ...preferences.enabledFeatures, orchestrator, wsl: true },
    },
  })
}

const launch = { agent: 'antigravity', ptyId: 'pty-1', cwd: 'C:\\repo' } as const

beforeEach(() => {
  vi.mocked(orchestratorAntigravityDir).mockClear()
  setFeatures(true)
})

describe('antigravityPlannerArgs', () => {
  it('registers the terminal as a planner and adds the folder with its tools', async () => {
    expect(await antigravityPlannerArgs(launch)).toEqual([
      '--add-dir',
      'C:\\Temp\\alethe-antigravity',
    ])
    expect(orchestratorAntigravityDir).toHaveBeenCalledWith('pty-1', 'Antigravity', 'C:\\repo')
  })

  it('names the folder in guest form inside WSL', async () => {
    const cwd = '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo'
    expect(await antigravityPlannerArgs({ ...launch, cwd })).toEqual([
      '--add-dir',
      '/mnt/c/Temp/alethe-antigravity',
    ])
  })

  it('adds nothing for other agents or while orchestration is off', async () => {
    expect(await antigravityPlannerArgs({ ...launch, agent: 'codex' })).toEqual([])
    setFeatures(false)
    expect(await antigravityPlannerArgs(launch)).toEqual([])
    expect(orchestratorAntigravityDir).not.toHaveBeenCalled()
  })

  it('still launches the agent when the folder cannot be written', async () => {
    vi.mocked(orchestratorAntigravityDir).mockRejectedValueOnce(new Error('disk full'))
    expect(await antigravityPlannerArgs(launch)).toEqual([])
  })
})
