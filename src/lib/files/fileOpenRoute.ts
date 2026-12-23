/** Decides where a file opened from a chat goes: the markdown reader, a file pane, or VS Code. */
import { isMarkdownPath } from '../sidebar/markdownSidebarHistory'

/** Media, archives, documents and compiled output: Alethe has no text view for these. */
// prettier-ignore
const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg', 'avif', 'tif', 'tiff', 'heic',
  'mp4', 'mov', 'webm', 'mkv', 'avi', 'mp3', 'wav', 'ogg', 'flac', 'm4a',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'psd',
  'zip', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'tar',
  'exe', 'dll', 'so', 'dylib', 'bin', 'wasm', 'o', 'a', 'lib', 'class', 'jar', 'pyc', 'node',
  'woff', 'woff2', 'ttf', 'otf', 'eot', 'db', 'sqlite', 'sqlite3',
])

/** A trailing `:line` or `:line:column`, as agents often print file references. */
const LINE_SUFFIX = /:\d+(?::\d+)?$/
const DRIVE_PATH = /^[a-zA-Z]:[\\/]/

export type FileOpenRoute =
  | { kind: 'markdownSidebar'; path: string }
  | { kind: 'filePane'; path: string; projectId: string; reusePaneId: string | null }
  | { kind: 'vscode'; path: string }

export type FileOpenPane = { id: string; kind?: string; filePath?: string }

export type FileOpenProject = {
  id: string
  path: string | null
  terminals: readonly FileOpenPane[]
}

export type FileOpenInput = {
  /** Absolute path of the file. */
  path: string
  /** Project that should host a new pane (the chat's), when known. */
  hostProjectId: string | null
  projects: readonly FileOpenProject[]
}

export function stripLineSuffix(path: string): string {
  return path.trim().replace(LINE_SUFFIX, '')
}

/** A comparable form of a path: forward slashes, no trailing slash, case-folded on Windows. */
export function comparablePath(path: string): string {
  const slashed = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return DRIVE_PATH.test(path) ? slashed.toLowerCase() : slashed
}

export function isBinaryPath(path: string): boolean {
  const name = path.split(/[\\/]/).pop() ?? ''
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return false
  return BINARY_EXTENSIONS.has(name.slice(dot + 1).toLowerCase())
}

/** The project whose folder holds `path`, the deepest one when folders nest. */
export function projectContaining(
  path: string,
  projects: readonly FileOpenProject[],
): FileOpenProject | null {
  const target = comparablePath(path)
  let best: FileOpenProject | null = null
  let bestLength = -1
  for (const project of projects) {
    if (!project.path) continue
    const root = comparablePath(project.path)
    if (!root || !(target === root || target.startsWith(`${root}/`))) continue
    if (root.length > bestLength) {
      best = project
      bestLength = root.length
    }
  }
  return best
}

export function routeFileOpen({ path, hostProjectId, projects }: FileOpenInput): FileOpenRoute {
  const clean = stripLineSuffix(path)
  if (isBinaryPath(clean)) return { kind: 'vscode', path: clean }
  if (isMarkdownPath(clean)) return { kind: 'markdownSidebar', path: clean }
  const host =
    projects.find((project) => project.id === hostProjectId) ?? projectContaining(clean, projects)
  if (!host) return { kind: 'vscode', path: clean }
  const wanted = comparablePath(clean)
  const reuse = host.terminals.find(
    (pane) => pane.kind === 'file' && pane.filePath && comparablePath(pane.filePath) === wanted,
  )
  return { kind: 'filePane', path: clean, projectId: host.id, reusePaneId: reuse?.id ?? null }
}
