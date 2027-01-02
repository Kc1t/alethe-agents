import { useProjectsStore } from '../../stores/projectsStore'
import { normalizeCwd } from '../platform/platform'
import { readProjectMarker } from '../tauri'
import type { Project } from '../types'

const trimSlashes = (path: string) => path.replace(/[\\/]+$/, '')

/** The last part of a path, which is what people call the project. */
export function folderName(path: string): string {
  return trimSlashes(path).split(/[\\/]/).pop() || path
}

/** Everything before the last part, with the home folder as `~`. */
export function folderParent(path: string, home: string | null): string {
  const clean = trimSlashes(path)
  const parent = clean.slice(0, clean.length - folderName(clean).length - 1)
  const base = home ? trimSlashes(home) : null
  if (!base || !parent.startsWith(base)) return parent
  const rest = parent.slice(base.length)
  return rest === '' || /^[\\/]/.test(rest) ? `~${rest}` : parent
}

async function savedProject(directory: string): Promise<Project | null> {
  try {
    const raw = await readProjectMarker(directory)
    const parsed = raw ? (JSON.parse(raw) as Partial<Project>) : null
    // The two fields checked are what importing reads without a default of its own.
    return parsed && typeof parsed.name === 'string' && Array.isArray(parsed.terminals)
      ? (parsed as Project)
      : null
  } catch {
    return null
  }
}

async function createFrom(directory: string, name?: string): Promise<Project> {
  const saved = await savedProject(directory)
  const store = useProjectsStore.getState()
  return saved
    ? store.importProjectFromFile(saved, null)
    : store.createProject({ name: name ?? folderName(directory), defaultCwd: directory })
}

/** The project of a folder: the one already on it, the one saved inside it, or a new one. */
export async function projectOfFolder(directory: string, name?: string): Promise<Project> {
  const folder = normalizeCwd(directory)
  const known = useProjectsStore
    .getState()
    .projects.find(
      (project) => !project.archived && normalizeCwd(project.defaultCwd ?? '') === folder,
    )
  return known ?? createFrom(directory, name)
}
