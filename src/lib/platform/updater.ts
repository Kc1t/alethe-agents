import { relaunch } from '@tauri-apps/plugin-process'
import { check, type DownloadEvent } from '@tauri-apps/plugin-updater'

import { flushProjectsState } from '../../stores/projectsStore'
import type { TFunction } from '../i18n'
import { downloadRelease, downloadUpdate, installDownloadedRelease } from '../tauri/releases'

export type UpdateInfo = {
  version: string
  currentVersion: string
  // Release notes from the `latest.json` body, when present
  notes: string | null

  date: string | null
}

// Sent by `running_copy.rs` when the package was installed but the open executable stayed old
const COPY_NOT_REPLACED_PREFIX = 'running_copy_not_replaced:'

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

export function updateFailureReason(t: TFunction, err: unknown): string {
  const reason = String(err)
  return reason.startsWith(COPY_NOT_REPLACED_PREFIX)
    ? t('update.copyNotReplaced', { path: reason.slice(COPY_NOT_REPLACED_PREFIX.length) })
    : reason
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
