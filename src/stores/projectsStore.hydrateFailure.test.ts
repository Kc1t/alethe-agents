import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { backupCorruptProjectsFile, loadProjectsFile, saveProjectsFile } from '../lib/tauri'
import { EMPTY_PROJECTS_FILE } from '../lib/types'
import { flushProjectsState, useProjectsStore } from './projectsStore'
import { useUiStore } from './uiStore'

vi.mock('../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/tauri')>()),
  listProfiles: vi.fn(async () => ({ active_profile_id: 'default', profiles: [] })),
  loadProjectsFile: vi.fn(),
  backupCorruptProjectsFile: vi.fn(async () => 'C:/data/projects.corrupt-1.json'),
  pruneAgentHandoffs: vi.fn(async () => undefined),
  recordAppEvent: vi.fn(async () => undefined),
  recordFrontendError: vi.fn(async () => undefined),
  saveProjectsFile: vi.fn(async () => undefined),
}))
vi.mock('../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const pushToast = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  useUiStore.setState({ pushToast })
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('projects.json that fails to load', () => {
  it('backs the file up, warns, and never overwrites it with the empty state', async () => {
    vi.mocked(loadProjectsFile).mockResolvedValue('{ "projects": [ broken')

    await useProjectsStore.getState().hydrate()

    expect(useProjectsStore.getState().hydrated).toBe(true)
    expect(backupCorruptProjectsFile).toHaveBeenCalledTimes(1)
    expect(pushToast).toHaveBeenCalledWith(
      expect.objectContaining({ body: expect.stringContaining('projects.corrupt-1.json') }),
    )

    useProjectsStore.getState().createProject({ name: 'App' })
    await vi.advanceTimersByTimeAsync(5_000)
    await flushProjectsState()
    expect(saveProjectsFile).not.toHaveBeenCalled()
  })

  it('saves again once a later load succeeds', async () => {
    vi.mocked(loadProjectsFile).mockRejectedValueOnce(new Error('denied'))
    await useProjectsStore.getState().hydrate()

    vi.mocked(loadProjectsFile).mockResolvedValueOnce(JSON.stringify(EMPTY_PROJECTS_FILE))
    await useProjectsStore.getState().hydrate()
    useProjectsStore.getState().createProject({ name: 'App' })
    await vi.advanceTimersByTimeAsync(5_000)

    expect(saveProjectsFile).toHaveBeenCalled()
  })
})
