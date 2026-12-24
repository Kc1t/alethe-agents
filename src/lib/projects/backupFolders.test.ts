import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import type { Project } from '../types'
import { flagMissingProjectFolders, recordProjectRemotes } from './backupFolders'

const { listDirectory, gitRemoteOrigin } = vi.hoisted(() => ({
  listDirectory: vi.fn(),
  gitRemoteOrigin: vi.fn(),
}))

vi.mock('../tauri/filesystem', () => ({ listDirectory }))
vi.mock('../tauri/cloud', () => ({ gitRemoteOrigin }))

const project = (id: string, fields: Partial<Project>): Project =>
  ({ id, name: id, terminals: [], ...fields }) as Project

const projects = () => useProjectsStore.getState().projects

describe('flagMissingProjectFolders', () => {
  beforeEach(() => {
    listDirectory.mockReset()
    gitRemoteOrigin.mockReset()
  })

  it('marks only the projects whose folder does not exist here', async () => {
    useProjectsStore.setState({
      projects: [
        project('here', { defaultCwd: 'C:\\code\\here' }),
        project('away', { defaultCwd: 'C:\\code\\away' }),
        project('none', {}),
      ],
    })
    listDirectory.mockImplementation(async (path: string) => {
      if (path === 'C:\\code\\away') throw new Error('not found')
      return []
    })

    const flagged = await flagMissingProjectFolders()

    expect(flagged).toBe(1)
    expect(projects().find((p) => p.id === 'away')?.pendingRelocation).toEqual({
      originalPath: 'C:\\code\\away',
    })
    expect(projects().find((p) => p.id === 'here')?.pendingRelocation).toBeUndefined()
    expect(listDirectory).toHaveBeenCalledTimes(2)
  })

  it('leaves a project already waiting for a folder as it is', async () => {
    useProjectsStore.setState({
      projects: [project('away', { pendingRelocation: { originalPath: 'C:\\old' } })],
    })

    expect(await flagMissingProjectFolders()).toBe(0)
    expect(listDirectory).not.toHaveBeenCalled()
  })
})

describe('recordProjectRemotes', () => {
  beforeEach(() => {
    gitRemoteOrigin.mockReset()
  })

  it('fills the repository URL of local projects so a backup can clone them elsewhere', async () => {
    useProjectsStore.setState({
      projects: [
        project('local', { defaultCwd: 'C:\\code\\local' }),
        project('known', { defaultCwd: 'C:\\code\\known', githubUrl: 'https://x/known.git' }),
        project('plain', { defaultCwd: 'C:\\code\\plain' }),
      ],
    })
    gitRemoteOrigin.mockImplementation(async (path: string) =>
      path === 'C:\\code\\local' ? 'https://github.com/me/local.git' : null,
    )

    await recordProjectRemotes()

    expect(projects().find((p) => p.id === 'local')?.githubUrl).toBe(
      'https://github.com/me/local.git',
    )
    expect(projects().find((p) => p.id === 'known')?.githubUrl).toBe('https://x/known.git')
    expect(projects().find((p) => p.id === 'plain')?.githubUrl).toBeUndefined()
    expect(gitRemoteOrigin).toHaveBeenCalledTimes(2)
  })
})
