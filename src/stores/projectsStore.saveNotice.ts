import { messageOf } from '../lib/errors'
import { getLocale, translate } from '../lib/i18n'
import { recordFrontendError } from '../lib/tauri'
import { useUiStore } from './uiStore'

/** Shortest gap between two failed saves written to the error log. */
export const SAVE_ERROR_LOG_INTERVAL_MS = 30_000

let lastLoggedAt = 0
/** Title of the toast shown for the current run of failed saves, or null while saves work. */
let failureTitle: string | null = null

/**
 * A failed projects.json save, which the store retries on its own. The first failure of a run
 * tells the user once, with a way to retry at once; the retries that follow stay quiet.
 */
export function noteProjectsSaveFailed(error: unknown, retryNow: () => void): void {
  console.error('Failed to persist projects.json; retrying.', error)
  const now = Date.now()
  if (now - lastLoggedAt >= SAVE_ERROR_LOG_INTERVAL_MS) {
    lastLoggedAt = now
    void recordFrontendError(String(error), null, 'projects.save')
  }
  if (failureTitle !== null) return
  const locale = getLocale()
  failureTitle = translate(locale, 'projects.saveFailedTitle')
  useUiStore.getState().pushToast({
    title: failureTitle,
    body: translate(locale, 'projects.saveFailedBody', { reason: messageOf(error) }),
    actions: [{ label: translate(locale, 'projects.saveRetryNow'), run: retryNow }],
  })
}

/** A save went through: after a run of failures, the warning goes and the user hears it worked. */
export function noteProjectsSaved(): void {
  if (failureTitle === null) return
  const ui = useUiStore.getState()
  for (const toast of ui.toasts) if (toast.title === failureTitle) ui.dismissToast(toast.id)
  failureTitle = null
  const locale = getLocale()
  ui.pushToast({
    title: translate(locale, 'projects.savedAgainTitle'),
    body: translate(locale, 'projects.savedAgainBody'),
  })
}
