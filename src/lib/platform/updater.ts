import { relaunch } from '@tauri-apps/plugin-process'
import { check, type DownloadEvent } from '@tauri-apps/plugin-updater'

import { flushProjectsState } from '../../stores/projectsStore'
import { downloadRelease, downloadUpdate, installDownloadedRelease } from '../tauri/releases'

export type UpdateInfo = {
  version: string
  currentVersion: string
  // Release notes from the `latest.json` body, when present
  notes: string | null

  date: string | null
}

export type UpdateProgress = { downloaded: number; total: number }

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const update = await check()
  if (!update) return null
  return {
    version: update.version,
    currentVersion: update.currentVersion,
    notes: update.body ?? null,
    date: update.date ?? null,
  }
}

export async function installPendingUpdate(
  onProgress?: (progress: UpdateProgress) => void,
): Promise<void> {
  await downloadUpdate(progressReporter(onProgress))
  await installDownloaded()
}

export async function installRelease(
  version: string,
  onProgress?: (progress: UpdateProgress) => void,
): Promise<void> {
  await downloadRelease(version, progressReporter(onProgress))
  await installDownloaded()
}

// The Rust install tears the app down first, so on Windows the installer outlives the app's job
async function installDownloaded(): Promise<void> {
  // Installing exits the process on Windows, so nothing after it can save.
  await flushProjectsState().catch(() => {})
  await installDownloadedRelease()
  await relaunch()
}

function progressReporter(
  onProgress?: (progress: UpdateProgress) => void,
): (event: DownloadEvent) => void {
  let total = 0
  let downloaded = 0
  return (event) => {
    switch (event.event) {
      case 'Started':
        total = event.data.contentLength ?? 0
        onProgress?.({ downloaded: 0, total })
        break
      case 'Progress':
        downloaded += event.data.chunkLength
        onProgress?.({ downloaded, total })
        break
      case 'Finished':
        onProgress?.({ downloaded: total, total })
        break
    }
  }
}
