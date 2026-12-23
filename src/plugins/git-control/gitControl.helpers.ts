import type { MessageKey } from '../../lib/i18n'

export const ERROR_KEYS: Record<string, MessageKey> = {
  git_not_found: 'git.error.notFound',
  not_a_git_repository: 'git.error.notRepository',
  directory_not_found: 'git.error.directory',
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
