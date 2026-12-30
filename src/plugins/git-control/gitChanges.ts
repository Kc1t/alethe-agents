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

export type ChangeTreeNode =
  | { type: 'folder'; path: string; name: string; items: ChangeItem[]; children: ChangeTreeNode[] }
  | { type: 'file'; item: ChangeItem }

type FolderDraft = { folders: Map<string, FolderDraft>; files: ChangeItem[] }

function emptyDraft(): FolderDraft {
  return { folders: new Map(), files: [] }
}

function itemsUnder(nodes: readonly ChangeTreeNode[]): ChangeItem[] {
  return nodes.flatMap((node) => (node.type === 'file' ? [node.item] : node.items))
}

function treeNodes(draft: FolderDraft, prefix: string): ChangeTreeNode[] {
  const folders = [...draft.folders.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, child]): ChangeTreeNode => {
      let label = name
      let node = child
      while (node.files.length === 0 && node.folders.size === 1) {
        const [nextName, next] = [...node.folders.entries()][0]
        label = `${label}/${nextName}`
        node = next
      }
      const path = prefix ? `${prefix}/${label}` : label
      const children = treeNodes(node, path)
      return { type: 'folder', path, name: label, items: itemsUnder(children), children }
    })
  const files = [...draft.files]
    .sort(byPath)
    .map((item): ChangeTreeNode => ({ type: 'file', item }))
  return [...folders, ...files]
}

export function changeTree(items: readonly ChangeItem[]): ChangeTreeNode[] {
  const root = emptyDraft()
  for (const item of items) {
    let node = root
    for (const part of item.path.split('/').slice(0, -1)) {
      let next = node.folders.get(part)
      if (!next) {
        next = emptyDraft()
        node.folders.set(part, next)
      }
      node = next
    }
    node.files.push(item)
  }
  return treeNodes(root, '')
}
