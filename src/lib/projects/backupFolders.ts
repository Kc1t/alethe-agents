import { flushProjectsState, useProjectsStore } from '../../stores/projectsStore'
import { gitRemoteOrigin } from '../tauri/cloud'
import { listDirectory } from '../tauri/filesystem'

async function folderExists(path: string): Promise<boolean> {
  return listDirectory(path).then(
    () => true,
    () => false,
  )
}

/**
 * Records the `origin` URL of projects that have none, so a backup restored on another machine
 * can offer to clone them. Saved before the export reads `projects.json`.
 */
export async function recordProjectRemotes(): Promise<void> {
  const store = useProjectsStore.getState()
  let recorded = 0
  for (const project of store.projects) {
    const path = project.defaultCwd?.trim()
    if (project.githubUrl || project.mode === 'agentSandbox' || !path) continue
    const remote = await gitRemoteOrigin(path).catch(() => null)
    if (!remote) continue
    store.setProjectGithubUrl(project.id, remote)
    recorded += 1
  }
  if (recorded) await flushProjectsState()
}

/**
 * After a backup import, marks each project whose folder does not exist on this machine, so its
 * settings offer to locate or clone it, and saves before the app reloads. Returns how many.
 */
export async function flagMissingProjectFolders(): Promise<number> {
  const missing: string[] = []
  for (const project of useProjectsStore.getState().projects) {
    const path = project.defaultCwd?.trim()
    if (project.pendingRelocation || !path) continue
    if (!(await folderExists(path))) missing.push(project.id)
  }
  if (!missing.length) return 0
  useProjectsStore.getState().flagMissingProjectFolders(missing)
  await flushProjectsState()
  return missing.length
}
