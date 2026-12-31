import { version as appVersion } from '../../../package.json'
import type { MessageKey } from '../i18n'
import type { ReleaseAction, ReleasePage } from './releasePages/releasePage.types'
import { V180_PAGE } from './releasePages/v180'
import { compareVersions } from './releases'

export type ReleaseHighlight = {
  title: MessageKey
  text?: MessageKey
  action?: { label: MessageKey; action: ReleaseAction }
}

export type ChangelogRelease = {
  version: string
  date: string
  /** A few sentences, for the summary on Home. */
  noteKeys: MessageKey[]
  /** The news page of the window Alethe opens on Home. Without them, it lists the notes. */
  highlights?: ReleaseHighlight[]
  /** Pictures and buttons, for a version with news. Without it, the page lists the notes. */
  page?: ReleasePage
}

/** Curated by hand, newest first. `npm run release` refuses to stamp a version that has no entry
 * here, so the notes for a release are written before it, not after. */
export const CHANGELOG_RELEASES: ChangelogRelease[] = [
  {
    version: '1.8.0',
    date: '2026-12-26',
    noteKeys: [
      'whatsNew.v180.note1',
      'whatsNew.v180.note2',
      'whatsNew.v180.note3',
      'whatsNew.v180.note4',
      'whatsNew.v180.note5',
      'whatsNew.v180.note6',
    ],
    highlights: [
      {
        title: 'home.news.split.title',
        text: 'home.news.split.text',
        action: { label: 'whatsNew.v180.split.try', action: 'orchestrate' },
      },
      {
        title: 'home.news.team.title',
        text: 'home.news.team.text',
        action: { label: 'whatsNew.v180.split.try', action: 'orchestrate' },
      },
      {
        title: 'home.news.git.title',
        text: 'home.news.git.text',
        action: { label: 'whatsNew.v180.git.open', action: 'sourceControl' },
      },
      { title: 'home.news.resume.title', text: 'home.news.resume.text' },
    ],
    page: V180_PAGE,
  },
  {
    version: '1.7.12',
    date: '2026-12-27',
    noteKeys: [
      'whatsNew.v1712.note1',
      'whatsNew.v1712.note2',
      'whatsNew.v1712.note3',
      'whatsNew.v1712.note4',
      'whatsNew.v1712.note5',
      'whatsNew.v1712.note6',
      'whatsNew.v1712.note7',
      'whatsNew.v1712.note8',
    ],
  },
  {
    version: '1.7.11',
    date: '2026-12-24',
    noteKeys: ['whatsNew.v1711.note1', 'whatsNew.v1711.note2', 'whatsNew.v1711.note3'],
  },
  {
    version: '1.7.10',
    date: '2026-12-17',
    noteKeys: [
      'whatsNew.v1710.note1',
      'whatsNew.v1710.note2',
      'whatsNew.v1710.note3',
      'whatsNew.v1710.note4',
      'whatsNew.v1710.note5',
      'whatsNew.v1710.note6',
      'whatsNew.v1710.note7',
    ],
  },
  {
    version: '1.7.9',
    date: '2026-12-13',
    noteKeys: [
      'whatsNew.v179.note1',
      'whatsNew.v179.note2',
      'whatsNew.v179.note3',
      'whatsNew.v179.note4',
      'whatsNew.v179.note5',
      'whatsNew.v179.note6',
      'whatsNew.v179.note7',
    ],
  },
  {
    version: '1.7.8',
    date: '2026-12-12',
    noteKeys: [
      'whatsNew.v178.note1',
      'whatsNew.v178.note2',
      'whatsNew.v178.note3',
      'whatsNew.v178.note4',
      'whatsNew.v178.note5',
      'whatsNew.v178.note6',
      'whatsNew.v178.note7',
    ],
  },
  {
    version: '1.7.7',
    date: '2026-12-08',
    noteKeys: [
      'whatsNew.v177.note1',
      'whatsNew.v177.note2',
      'whatsNew.v177.note3',
      'whatsNew.v177.note4',
      'whatsNew.v177.note5',
      'whatsNew.v177.note6',
      'whatsNew.v177.note7',
    ],
  },
  {
    version: '1.7.6',
    date: '2026-12-07',
    noteKeys: ['whatsNew.v176.note1'],
  },
  {
    version: '1.7.5',
    date: '2026-12-01',
    noteKeys: [
      'whatsNew.v175.note1',
      'whatsNew.v175.note2',
      'whatsNew.v175.note3',
      'whatsNew.v175.note4',
      'whatsNew.v175.note5',
      'whatsNew.v175.note6',
      'whatsNew.v175.note7',
      'whatsNew.v175.note8',
    ],
  },
  {
    version: '1.7.0',
    date: '2026-09-20',
    noteKeys: [
      'whatsNew.v170.note1',
      'whatsNew.v170.note2',
      'whatsNew.v170.note3',
      'whatsNew.v170.note4',
      'whatsNew.v170.note5',
      'whatsNew.v170.note6',
      'whatsNew.v170.note7',
      'whatsNew.v170.note8',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-08-17',
    noteKeys: [
      'whatsNew.v160.note1',
      'whatsNew.v160.note2',
      'whatsNew.v160.note3',
      'whatsNew.v160.note4',
      'whatsNew.v160.note5',
      'whatsNew.v160.note6',
      'whatsNew.v160.note7',
      'whatsNew.v160.note8',
    ],
  },
  {
    version: '1.5.0',
    date: '2026-08-09',
    noteKeys: [
      'whatsNew.v150.note1',
      'whatsNew.v150.note2',
      'whatsNew.v150.note3',
      'whatsNew.v150.note4',
      'whatsNew.v150.note5',
      'whatsNew.v150.note6',
    ],
  },
  {
    version: '1.4.1',
    date: '2026-08-07',
    noteKeys: ['whatsNew.v141.note1'],
  },
  {
    version: '1.4.0',
    date: '2026-08-07',
    noteKeys: [
      'whatsNew.v140.note1',
      'whatsNew.v140.note2',
      'whatsNew.v140.note3',
      'whatsNew.v140.note4',
      'whatsNew.v140.note5',
      'whatsNew.v140.note6',
      'whatsNew.v140.note7',
      'whatsNew.v140.note8',
      'whatsNew.v140.note9',
      'whatsNew.v140.note10',
      'whatsNew.v140.note11',
      'whatsNew.v140.note12',
      'whatsNew.v140.note13',
    ],
  },
  {
    version: '1.3.0',
    date: '2026-07-27',
    noteKeys: [
      'whatsNew.v130.note1',
      'whatsNew.v130.note2',
      'whatsNew.v130.note3',
      'whatsNew.v130.note4',
      'whatsNew.v130.note5',
      'whatsNew.v130.note6',
      'whatsNew.v130.note7',
      'whatsNew.v130.note8',
    ],
  },
]

/** The version of the running build. Read from `package.json`, never from the list above: the
 * list can lag or lead the build, and the panel title must not follow it. */
export const CURRENT_VERSION = appVersion

/** The versions a build may talk about. The list can run one release ahead of the build. */
export function releasesUpTo(version: string): ChangelogRelease[] {
  return CHANGELOG_RELEASES.filter((release) => compareVersions(release.version, version) <= 0)
}

/** What this build shows. A development build also shows the notes that are being written. */
export const SHOWN_RELEASES = import.meta.env.DEV
  ? CHANGELOG_RELEASES
  : releasesUpTo(CURRENT_VERSION)

/** Release dates are calendar days (the changelog uses UTC). `new Date('YYYY-MM-DD')` is UTC midnight,
 * so formatting it in the viewer's time zone shows the previous day anywhere west of UTC. */
export function formatReleaseDate(date: string, locale: string): string {
  return new Date(date).toLocaleDateString(locale, { timeZone: 'UTC' })
}
