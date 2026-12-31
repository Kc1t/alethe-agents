import type { ChangelogRelease, ReleaseHighlight } from '../../../lib/platform/changelogData'
import type { Pose } from './useCharacter'

export const TYPING_GRACE_MS = 3000
export const FINISHED_RECENT_MS = 10 * 60 * 1000
export function chooseMood(input: {
  typing: boolean
  noAgent: boolean
  waiting: boolean
  finished: boolean
  hour: number
}): Pose {
  if (input.typing) return 'look'
  if (input.noAgent || input.waiting) return 'point'
  if (input.finished) return 'cheer'
  if (input.hour >= 22 || input.hour < 6) return 'sleep'
  if (input.hour < 9) return 'coffee'
  return 'wave'
}
export function releaseHighlights(release: ChangelogRelease): ReleaseHighlight[] {
  if (release.highlights?.length) return release.highlights.slice(0, 4)
  return release.noteKeys.slice(0, 4).map((title) => ({ title }))
}
export function hasUnopenedNews(
  openedVersion: string | null,
  version: string | undefined,
  hasProject: boolean,
): boolean {
  return hasProject && Boolean(version) && openedVersion !== version
}
