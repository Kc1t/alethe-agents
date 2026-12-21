import { type MouseEvent, useContext } from 'react'

import { type FileOpenHost, openFileInApp, openPathInVscode } from '../../lib/files/openFileInApp'
import { ChatMediaContext } from './chatLightbox'

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i
const DRIVE_PATH = /^[a-zA-Z]:[\\/]/
const FILE_URL = /^file:\/\/\/?/i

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

/** Always VS Code: the secondary "Open in VS Code" action and media sources. */
export function openFileInVscode(path: string, cwd: string): void {
  openPathInVscode(absolutePath(path, cwd))
}

/**
 * Opens a file the chat mentions: inside Alethe (markdown reader or file pane, see
 * `openFileInApp`), or in VS Code when Ctrl (Cmd) is held on the click.
 */
export function openChatFile(
  path: string,
  cwd: string,
  host: FileOpenHost,
  event?: Pick<MouseEvent, 'ctrlKey' | 'metaKey'>,
): void {
  if (event && (event.ctrlKey || event.metaKey)) {
    openFileInVscode(path, cwd)
    return
  }
  openFileInApp(absolutePath(path, cwd), host)
}

/** The chat that renders the current element, as a host for files it opens. */
export function useChatFileHost(): FileOpenHost {
  const { paneId, projectId } = useContext(ChatMediaContext)
  return { paneId, projectId }
}

/**
 * The local file a markdown link points at, or null for web links, anchors and other schemes.
 * Relative links resolve against `cwd`; with no cwd they cannot be resolved.
 */
export function localFileTarget(href: string, cwd: string): string | null {
  const trimmed = href.trim()
  if (!trimmed || trimmed.startsWith('#')) return null
  let path = trimmed
  if (FILE_URL.test(path)) {
    path = path.replace(FILE_URL, '')
    if (!DRIVE_PATH.test(path)) path = `/${path}`
  } else if (URL_SCHEME.test(path) && !DRIVE_PATH.test(path)) {
    return null
  }
  try {
    path = decodeURI(path)
  } catch {
    return null
  }
  const absolute = DRIVE_PATH.test(path) || path.startsWith('/') || path.startsWith('\\')
  if (!absolute && !cwd) return null
  return absolutePath(path, cwd)
}
