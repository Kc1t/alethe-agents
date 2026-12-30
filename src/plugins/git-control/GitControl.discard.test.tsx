import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const dialog = vi.hoisted(() => ({ confirmAction: vi.fn() }))
vi.mock('../../lib/platform/dialog', async (original) => ({
  ...(await original<typeof import('../../lib/platform/dialog')>()),
  ...dialog,
}))

const tauri = vi.hoisted(() => ({
  gitDiscard: vi.fn(),
  gitDiscoverRepositories: vi.fn(),
  gitStatus: vi.fn(),
}))
vi.mock('../../lib/tauri', async (original) => ({
  ...(await original<typeof import('../../lib/tauri')>()),
  ...tauri,
}))

vi.mock('./GitCommitPanel', () => ({ GitCommitPanel: () => null }))
vi.mock('./GitGraph', () => ({ GitGraph: () => null }))
vi.mock('./IncomingOutgoing', () => ({ IncomingOutgoing: () => null }))

import { GitControl } from './GitControl'
import { useGitFilesView } from './gitFilesView'

const ROOT = '/work/app'

beforeEach(() => {
  vi.clearAllMocks()
  tauri.gitDiscard.mockResolvedValue(undefined)
  tauri.gitDiscoverRepositories.mockResolvedValue([{ root: ROOT, name: 'app', relative: '' }])
  tauri.gitStatus.mockResolvedValue({
    repoRoot: ROOT,
    branch: 'main',
    detached: false,
    ahead: 0,
    behind: 0,
    staged: [],
    changes: [{ path: 'src/a.ts', originalPath: null, status: 'M' }],
    untracked: [{ path: 'notes.txt', originalPath: null, status: '?' }],
    conflicts: [],
  })
})

afterEach(cleanup)

async function discardAll(answer: Promise<boolean>) {
  dialog.confirmAction.mockReturnValue(answer)
  render(<GitControl projectId="p1" cwd={ROOT} ptyId={null} terminalName="app" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Discard all changes' }))
  await waitFor(() => expect(dialog.confirmAction).toHaveBeenCalledOnce())
  await new Promise((resolve) => setTimeout(resolve))
}

describe('discarding changes in Source Control', () => {
  it('waits for the answer', async () => {
    await discardAll(new Promise(() => undefined))
    expect(tauri.gitDiscard).not.toHaveBeenCalled()
  })

  it('keeps every file when the answer is no', async () => {
    await discardAll(Promise.resolve(false))
    expect(tauri.gitDiscard).not.toHaveBeenCalled()
  })

  it('discards tracked and untracked files when the answer is yes', async () => {
    await discardAll(Promise.resolve(true))
    await waitFor(() => expect(tauri.gitDiscard).toHaveBeenCalledTimes(2))
    expect(tauri.gitDiscard).toHaveBeenCalledWith(ROOT, ['src/a.ts'], false)
    expect(tauri.gitDiscard).toHaveBeenCalledWith(ROOT, ['notes.txt'], true)
  })
})

describe('the changed files', () => {
  it('start as a tree and switch to a flat list', async () => {
    useGitFilesView.setState({ view: 'tree' })
    render(<GitControl projectId="p1" cwd={ROOT} ptyId={null} terminalName="app" />)

    const folder = await screen.findByRole('button', { name: 'src' })
    expect(folder.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('a.ts')).toBeInTheDocument()

    fireEvent.click(folder)
    expect(screen.queryByText('a.ts')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'View as list' }))
    expect(screen.queryByRole('button', { name: 'src' })).toBeNull()
    expect(screen.getByText('a.ts')).toBeInTheDocument()
  })
})
