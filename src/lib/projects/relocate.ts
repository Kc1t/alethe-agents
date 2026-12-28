import type { Project, Terminal } from '../types'

const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/

function unify(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '')
}

function comparable(path: string): string {
  return WINDOWS_PATH.test(path) ? unify(path).toLowerCase() : unify(path)
}

/** Where `path` lands when the folder `from` moves to `to`; null when `path` is not inside `from`. */
export function movePathUnder(path: string, from: string, to: string): string | null {
  const base = comparable(from)
  if (!base) return null
  const target = comparable(path)
  if (target === base) return to
  if (!target.startsWith(`${base}/`)) return null
  const rest = unify(path).slice(base.length + 1)
  const separator = WINDOWS_PATH.test(to) ? '\\' : '/'
  return `${to.replace(/[\\/]+$/, '')}${separator}${rest.split('/').join(separator)}`
}

/**
 * Points the project at `to` and moves every chat that lived inside its old folder to the same
 * place under `to`, so the chats start again without each one being fixed by hand.
 */
export function relocateProjectFolders(project: Project, to: string): Project {
  const from = project.pendingRelocation?.originalPath ?? project.defaultCwd ?? ''
  const move = (cwd: string): string => movePathUnder(cwd, from, to) ?? cwd
  const terminals = project.terminals.map((terminal): Terminal => ({
    ...terminal,
    cwd: move(terminal.cwd),
    tabs: terminal.tabs.map((tab) => ({ ...tab, cwd: move(tab.cwd) })),
  }))
  return { ...project, defaultCwd: to, pendingRelocation: undefined, terminals }
}
