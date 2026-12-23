import type { GitFileChange, GitRepositoryStatus } from '../../lib/tauri'

export type ChangeGroupKind = 'conflicts' | 'staged' | 'changes'

export type ChangeKind = 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'conflict'

export type ChangeItem = GitFileChange & { kind: ChangeKind; untracked: boolean }

function kindOf(status: string): ChangeKind {
  const code = (status.trim()[0] ?? '').toUpperCase()
  if (code === 'A') return 'added'
  if (code === 'D') return 'deleted'
  if (code === 'R' || code === 'C') return 'renamed'
  return 'modified'
}

const KIND_LETTER: Record<ChangeKind, string> = {
  added: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R',
  untracked: 'U',
  conflict: '!',
}

export function kindLetter(kind: ChangeKind): string {
  return KIND_LETTER[kind]
}

const byPath = (a: ChangeItem, b: ChangeItem) => a.path.localeCompare(b.path)

export function changeGroups(status: GitRepositoryStatus): Record<ChangeGroupKind, ChangeItem[]> {
  return {
    conflicts: status.conflicts
      .map((change) => ({ ...change, kind: 'conflict' as const, untracked: false }))
      .sort(byPath),
    staged: status.staged
      .map((change) => ({ ...change, kind: kindOf(change.status), untracked: false }))
      .sort(byPath),
    changes: [
      ...status.changes.map((change) => ({
        ...change,
        kind: kindOf(change.status),
        untracked: false,
      })),
      ...status.untracked.map((change) => ({
        ...change,
        kind: 'untracked' as const,
        untracked: true,
      })),
    ].sort(byPath),
  }
}

export function uniqueCount(status: GitRepositoryStatus): number {
  return new Set(
    [...status.staged, ...status.changes, ...status.untracked, ...status.conflicts].map(
      (change) => change.path,
    ),
  ).size
}

export function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf('/')
  return slash < 0
    ? { dir: '', name: path }
    : { dir: path.slice(0, slash), name: path.slice(slash + 1) }
}
