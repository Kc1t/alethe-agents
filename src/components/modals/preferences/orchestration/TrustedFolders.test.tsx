import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type * as tauri from '../../../../lib/tauri'
import { EMPTY_PROJECTS_FILE } from '../../../../lib/types'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { TrustedFolders } from './TrustedFolders'

const mocks = vi.hoisted(() => ({
  pick: vi.fn<() => Promise<string | null>>(),
  choose: vi.fn<typeof tauri.trustedFolderChoice>(),
}))
vi.mock('../../../../lib/platform/dialog', () => ({ pickDirectory: mocks.pick }))
vi.mock('../../../../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof tauri>()),
  trustedFolderChoice: mocks.choose,
}))

const listed = () => useProjectsStore.getState().preferences.orchestration.trustedFolders
const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add folder…' }))

beforeEach(() => {
  vi.clearAllMocks()
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  mocks.pick.mockResolvedValue('/work/link')
  mocks.choose.mockResolvedValue({ kind: 'allowed', value: '/work/shop' })
})

describe('the trusted folders', () => {
  it('are none until the person adds one, listed as the folder it really is', async () => {
    render(<TrustedFolders />)
    expect(listed()).toBeUndefined()
    expect(screen.queryByRole('list')).toBeNull()

    add()
    await screen.findByText('/work/shop')
    expect(mocks.choose).toHaveBeenCalledWith('/work/link')
    add()
    await waitFor(() => expect(mocks.choose).toHaveBeenCalledTimes(2))
    expect(listed()).toEqual(['/work/shop'])

    fireEvent.click(screen.getByRole('button', { name: 'Remove /work/shop' }))
    expect(listed()).toBeUndefined()
  })

  it.each([
    ['tooBroad' as const, /not the whole home folder or drive/],
    ['wsl' as const, /inside WSL cannot be added yet/],
  ])('say why a folder was refused: %s', async (value, reason) => {
    mocks.choose.mockResolvedValue({ kind: 'refused', value })
    render(<TrustedFolders />)
    add()
    expect(await screen.findByRole('alert')).toHaveTextContent(reason)
    expect(listed()).toBeUndefined()
  })

  it('stay as they are when the person picks nothing', async () => {
    mocks.pick.mockResolvedValue(null)
    render(<TrustedFolders />)
    add()
    await waitFor(() => expect(mocks.pick).toHaveBeenCalled())
    expect(mocks.choose).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
