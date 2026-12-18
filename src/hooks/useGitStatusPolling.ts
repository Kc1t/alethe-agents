import { useEffect } from 'react'

/** How often a visible git panel re-reads `git status` while Alethe has focus. */
export const GIT_POLL_FOCUSED_MS = 3000
/**
 * While another app has focus the window may still be on screen (Windows keeps it "visible"),
 * so the panel keeps polling, but slower: each read spawns git, which Defender scans.
 */
export const GIT_POLL_UNFOCUSED_MS = 15_000

/** Whether an interval tick should re-read git status, given when the last quiet read ran. */
export function gitPollDue(lastPollAt: number, now: number): boolean {
  if (document.visibilityState !== 'visible') return false
  return document.hasFocus() || now - lastPollAt >= GIT_POLL_UNFOCUSED_MS
}

/**
 * Re-reads git status on an interval and whenever the window regains focus. `refresh(true)` is the
 * caller's quiet refresh: it throttles itself and records when it last ran in `lastPollAt`.
 */
export function useGitStatusPolling(
  refresh: (quiet: boolean) => Promise<void>,
  lastPollAt: { readonly current: number },
): void {
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (gitPollDue(lastPollAt.current, Date.now())) void refresh(true)
    }, GIT_POLL_FOCUSED_MS)
    const onFocus = () => void refresh(true)
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh, lastPollAt])
}
