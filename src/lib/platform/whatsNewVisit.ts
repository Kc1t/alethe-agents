import { compareVersions } from './releases'

/** Kept per computer, not per profile: the app is updated once for everyone. */
const SEEN_KEY = 'alethe:whats-new-seen'

type Visit = {
  current: string
  /** The last version that ran here, or null when none left a mark. */
  seen: string | null
  /** False on a first install, where nothing is new yet. */
  setUp: boolean
  wanted: boolean
}

export function shouldOpenWhatsNew({ current, seen, setUp, wanted }: Visit): boolean {
  if (!setUp || !wanted) return false
  return seen === null || compareVersions(current, seen) > 0
}

export function readSeenVersion(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY)
  } catch {
    return null
  }
}

export function saveSeenVersion(version: string): void {
  try {
    localStorage.setItem(SEEN_KEY, version)
  } catch (error) {
    console.warn('[whats-new] version not saved', error)
  }
}
