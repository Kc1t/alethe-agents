import { projectOfFolder } from '../projects/openFolder'
import type { AppSetup, OtherApp } from '../tauri'

export const OTHER_APP_LABELS: Record<OtherApp, string> = {
  orca: 'Orca',
  t3: 'T3 Code',
  maestri: 'Maestri',
}

// One at a time: two apps can list the same folder, and it must become a single project.
export async function importAppProjects(apps: readonly AppSetup[]): Promise<string[]> {
  const failed: string[] = []
  for (const { name, path } of apps.flatMap((entry) => entry.projects)) {
    try {
      await projectOfFolder(path, name)
    } catch {
      failed.push(name)
    }
  }
  return failed
}
