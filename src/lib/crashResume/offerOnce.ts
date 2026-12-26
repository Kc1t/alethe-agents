import type { CrashReport } from '../tauri'

/**
 * The core keeps returning the same crash report for the whole process, and sessionStorage lives
 * exactly as long as the webview process, across reloads and profile switches.
 */
export const CRASH_RESUME_OFFERED_KEY = 'alethe:crash-resume:offered'

function crashIdentity({ session }: CrashReport): string {
  return `${session.started_at_ms}:${session.last_heartbeat_ms}`
}

/**
 * True the first time a crash report is seen in this process, and marks it as offered; false after
 * that, so a webview reload does not offer to resume the agents that are working now.
 */
export function claimCrashResumeOffer(report: CrashReport): boolean {
  const identity = crashIdentity(report)
  try {
    if (sessionStorage.getItem(CRASH_RESUME_OFFERED_KEY) === identity) return false
    sessionStorage.setItem(CRASH_RESUME_OFFERED_KEY, identity)
  } catch {
    // Without sessionStorage the offer can repeat on a reload, which beats never making it.
  }
  return true
}
