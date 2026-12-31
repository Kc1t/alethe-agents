import type { ReactElement } from 'react'

import { getGreeting } from '../../lib/greeting'
import { intlLocale } from '../../lib/i18n'
import { getFirstName } from '../../lib/projects/profile'
import type { Project } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import styles from './HomeHero.module.css'
import { HomeQuickLaunch } from './HomeQuickLaunch'
import { NowPlayingWidget } from './NowPlayingWidget'
import { HomeScene } from './scene/HomeScene'
type Props = { now: Date; recentProjects: Project[] }
export function HomeHero({ now, recentProjects }: Props): ReactElement {
  const preferences = useProjectsStore((s) => s.preferences)
  const date = new Intl.DateTimeFormat(intlLocale(preferences.language), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now)
  return (
    <>
      <div className={styles.identity}>
        <h1 className={styles.greeting}>
          {getGreeting(now, preferences.language)}, {getFirstName(preferences.displayName)}.
        </h1>
        <p className={styles.date}>{date}</p>
        <NowPlayingWidget enabled />
      </div>
      <div className={styles.prompt}>
        <HomeScene now={now} />
        <HomeQuickLaunch recentProjects={recentProjects} />
      </div>
    </>
  )
}
