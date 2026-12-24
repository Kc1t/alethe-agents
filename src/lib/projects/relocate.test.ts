import { describe, expect, it } from 'vitest'

import type { Project, SubTab, Terminal } from '../types'
import { movePathUnder, relocateProjectFolders } from './relocate'

const tab = (cwd: string): SubTab => ({ cwd }) as SubTab
const terminal = (id: string, cwd: string, tabCwds = [cwd]): Terminal =>
  ({ id, cwd, tabs: tabCwds.map(tab) }) as Terminal
const project = (fields: Partial<Project>): Project =>
  ({ id: 'p1', name: 'Repo', terminals: [], ...fields }) as Project

describe('movePathUnder', () => {
  it('maps the folder itself and anything inside it', () => {
    expect(movePathUnder('C:\\code\\repo', 'C:\\code\\repo', 'D:\\work\\repo')).toBe(
      'D:\\work\\repo',
    )
    expect(
      movePathUnder('C:\\code\\repo\\.alethe\\worktrees\\cl-1', 'C:\\code\\repo', 'D:\\work\\repo'),
    ).toBe('D:\\work\\repo\\.alethe\\worktrees\\cl-1')
  })

  it('ignores case and separators on Windows paths', () => {
    expect(movePathUnder('c:/Code/REPO/src', 'C:\\code\\repo\\', 'D:\\repo')).toBe('D:\\repo\\src')
  })

  it('keeps POSIX paths case-sensitive and uses their separator', () => {
    expect(movePathUnder('/home/me/repo/app', '/home/me/repo', '/srv/repo')).toBe('/srv/repo/app')
    expect(movePathUnder('/home/me/Repo/app', '/home/me/repo', '/srv/repo')).toBeNull()
  })

  it('leaves out paths that only share a name prefix or sit elsewhere', () => {
    expect(movePathUnder('C:\\code\\repo2', 'C:\\code\\repo', 'D:\\repo')).toBeNull()
    expect(movePathUnder('C:\\other', 'C:\\code\\repo', 'D:\\repo')).toBeNull()
    expect(movePathUnder('C:\\code\\repo', '', 'D:\\repo')).toBeNull()
  })
})

describe('relocateProjectFolders', () => {
  it('moves the chats inside the old folder and keeps the others', () => {
    const before = project({
      defaultCwd: 'C:\\code\\repo',
      pendingRelocation: { originalPath: 'C:\\code\\repo' },
      terminals: [
        terminal('t1', 'C:\\code\\repo'),
        terminal('t2', 'C:\\code\\repo\\.alethe\\worktrees\\cl-1'),
        terminal('t3', 'C:\\elsewhere'),
      ],
    })

    const after = relocateProjectFolders(before, 'D:\\repo')

    expect(after.defaultCwd).toBe('D:\\repo')
    expect(after.pendingRelocation).toBeUndefined()
    expect(after.terminals.map((t) => t.cwd)).toEqual([
      'D:\\repo',
      'D:\\repo\\.alethe\\worktrees\\cl-1',
      'C:\\elsewhere',
    ])
    expect(after.terminals[1].tabs[0].cwd).toBe('D:\\repo\\.alethe\\worktrees\\cl-1')
  })

  it('reads the old folder from the pending relocation when the project has no folder', () => {
    const before = project({
      pendingRelocation: { originalPath: 'C:\\code\\repo' },
      terminals: [terminal('t1', 'C:\\code\\repo\\api')],
    })

    expect(relocateProjectFolders(before, 'E:\\repo').terminals[0].cwd).toBe('E:\\repo\\api')
  })
})
