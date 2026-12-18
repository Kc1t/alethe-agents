import type { MessageKey } from '../../lib/i18n'
import type { GitFileChange } from '../../lib/tauri'

export type GroupKind = 'staged' | 'changes' | 'untracked' | 'conflicts'

export const ERROR_KEYS: Record<string, MessageKey> = {
  git_not_found: 'git.error.notFound',
  not_a_git_repository: 'git.error.notRepository',
  directory_not_found: 'git.error.directory',
}
type DirNode = { type: 'dir'; name: string; path: string; children: TreeNode[] }
type FileNode = { type: 'file'; name: string; change: GitFileChange }
export type TreeNode = DirNode | FileNode

export function buildTree(items: GitFileChange[]): TreeNode[] {
  const root: DirNode = { type: 'dir', name: '', path: '', children: [] }
  for (const change of items) {
    const parts = change.path.split('/')
    const fileName = parts.pop() ?? change.path
    let cursor = root
    let acc = ''
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part
      let next = cursor.children.find(
        (child): child is DirNode => child.type === 'dir' && child.name === part,
      )
      if (!next) {
        next = { type: 'dir', name: part, path: acc, children: [] }
        cursor.children.push(next)
      }
      cursor = next
    }
    cursor.children.push({ type: 'file', name: fileName, change })
  }
  return root.children.map(compress).sort(compareNodes)
}

function compress(node: TreeNode): TreeNode {
  if (node.type === 'file') return node
  let current = node
  while (current.children.length === 1 && current.children[0].type === 'dir') {
    const only = current.children[0]
    current = {
      type: 'dir',
      name: `${current.name}/${only.name}`,
      path: only.path,
      children: only.children,
    }
  }
  current.children = current.children.map(compress).sort(compareNodes)
  return current
}

function compareNodes(a: TreeNode, b: TreeNode): number {
  if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
  return a.name.localeCompare(b.name)
}

export function collectPaths(node: TreeNode): string[] {
  if (node.type === 'file') return [node.change.path]
  return node.children.flatMap(collectPaths)
}

export function uniquePaths(items: GitFileChange[]): string[] {
  return [...new Set(items.map((item) => item.path))]
}

export function errorCode(error: unknown): string {
  const value = String(error)
  return Object.keys(ERROR_KEYS).find((key) => value.includes(key)) ?? value
}

export function absoluteRepoPath(repoRoot: string, relativePath: string): string {
  if (/^(?:[A-Za-z]:[\\/]|\/)/.test(relativePath)) return relativePath
  const separator = repoRoot.includes('\\') ? '\\' : '/'
  return `${repoRoot.replace(/[\\/]+$/, '')}${separator}${relativePath.replace(/^[\\/]+/, '').replace(/[\\/]/g, separator)}`
}
