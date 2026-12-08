import { relaunch } from '@tauri-apps/plugin-process'
import { check, type DownloadEvent, type Update } from '@tauri-apps/plugin-updater'

import { flushProjectsState } from '../stores/projectsStore'
import { downloadRelease, installDownloadedRelease } from './tauri/releases'

export type UpdateInfo = {
  version: string
  currentVersion: string
  // Release notes from the `latest.json` body, when present
  notes: string | null

  date: string | null
}

export type UpdateProgress = { downloaded: number; total: number }

let pending: Update | null = null

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const update = await check()
  if (!update) {
    pending = null
    return null
  }
  pending = update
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
  // The banner lives in the store and outlives this module: a hot reload in development, or any
  // path that re-evaluates this file, leaves the notice on screen with nothing behind it. Asking
  // again costs one request and keeps the button honest instead of failing on a lost reference.
  if (!pending) pending = await check()
  if (!pending) throw new Error('No update is pending: it may already be installed.')
  await pending.download(progressReporter(onProgress))
  // Installing exits the process on Windows, so nothing after it can save.
  await flushProjectsState().catch(() => {})
  await pending.install()

  await relaunch()
}

export async function installRelease(
  version: string,
  onProgress?: (progress: UpdateProgress) => void,
): Promise<void> {
  await downloadRelease(version, progressReporter(onProgress))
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
