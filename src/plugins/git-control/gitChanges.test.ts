import { describe, expect, it } from 'vitest'

import type { GitRepositoryStatus } from '../../lib/tauri'
import {
  changeGroups,
  type ChangeItem,
  changeTree,
  type ChangeTreeNode,
  kindLetter,
  splitPath,
  uniqueCount,
} from './gitChanges'

const status = (patch: Partial<GitRepositoryStatus>): GitRepositoryStatus => ({
  repoRoot: '/r',
  branch: 'main',
  detached: false,
  ahead: 0,
  behind: 0,
  staged: [],
  changes: [],
  untracked: [],
  conflicts: [],
  ...patch,
})

const change = (path: string, statusCode = 'M') => ({
  path,
  originalPath: null,
  status: statusCode,
})

describe('git changes', () => {
  it('groups changes like VS Code, untracked files under Changes', () => {
    const groups = changeGroups(
      status({
        staged: [change('b.ts', 'A')],
        changes: [change('z.ts'), change('b.ts')],
        untracked: [change('new.ts', '?')],
        conflicts: [change('c.ts', 'UU')],
      }),
    )
    expect(groups.staged.map((item) => kindLetter(item.kind))).toEqual(['A'])
    expect(groups.changes.map((item) => `${item.path}:${kindLetter(item.kind)}`)).toEqual([
      'b.ts:M',
      'new.ts:U',
      'z.ts:M',
    ])
    expect(groups.conflicts[0].kind).toBe('conflict')
  })

  it('counts a partly staged file once', () => {
    expect(uniqueCount(status({ staged: [change('a.ts')], changes: [change('a.ts')] }))).toBe(1)
  })

  it('splits a path into folder and file name', () => {
    expect(splitPath('src/app/main.ts')).toEqual({ dir: 'src/app', name: 'main.ts' })
    expect(splitPath('README.md')).toEqual({ dir: '', name: 'README.md' })
  })
})

const item = (path: string): ChangeItem => ({
  path,
  originalPath: null,
  status: 'M',
  kind: 'modified',
  untracked: false,
})

function outline(nodes: readonly ChangeTreeNode[], depth = 0): string[] {
  return nodes.flatMap((node) =>
    node.type === 'file'
      ? [`${'  '.repeat(depth)}${node.item.path.split('/').pop()}`]
      : [
          `${'  '.repeat(depth)}${node.name}/ (${node.items.length})`,
          ...outline(node.children, depth + 1),
        ],
  )
}

describe('changeTree', () => {
  it('nests files under folders, folders first, and joins folders with one child', () => {
    const tree = changeTree([
      item('README.md'),
      item('src/lib/git/status.ts'),
      item('src/lib/git/diff.ts'),
      item('src/app.tsx'),
      item('docs/guide/intro.md'),
    ])
    expect(outline(tree)).toEqual([
      'docs/guide/ (1)',
      '  intro.md',
      'src/ (3)',
      '  lib/git/ (2)',
      '    diff.ts',
      '    status.ts',
      '  app.tsx',
      'README.md',
    ])
  })

  it('gives each folder the full path it stands for', () => {
    const [docs] = changeTree([item('docs/guide/intro.md')])
    expect(docs.type === 'folder' && docs.path).toBe('docs/guide')
  })
})
