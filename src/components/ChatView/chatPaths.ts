import { openInVscode } from '../../lib/tauri'

export function absolutePath(path: string, cwd: string): string {
  if (/^([a-zA-Z]:[\\/]|[\\/])/.test(path)) return path
  return `${cwd.replace(/[\\/]+$/, '')}/${path.replace(/^\.[\\/]/, '')}`
}

export function relativePath(path: string, cwd: string): string {
  const normalized = path.replace(/\\/g, '/')
  const base = cwd.replace(/\\/g, '/').replace(/\/+$/, '')
  return normalized.toLowerCase().startsWith(`${base.toLowerCase()}/`)
    ? normalized.slice(base.length + 1)
    : normalized
}

export function openFile(path: string, cwd: string) {
  void openInVscode(absolutePath(path, cwd)).catch((error) =>
    console.warn('[chat] open file failed', error),
  )
}
