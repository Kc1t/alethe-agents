import { type ReactElement } from 'react'

import { useProjectsStore } from '../../stores/projectsStore'
import { HomeBackdrop } from './HomeBackdrop'
import { HomeContinue } from './HomeContinue'
import { HomeFooter } from './HomeFooter'
import { HomeHero } from './HomeHero'
import styles from './HomeView.module.css'
import { SetupWalkthrough } from './SetupWalkthrough'
import { useHomeAgents } from './useHomeAgents'
import { useHomeClock } from './useHomeClock'
export function HomeView(): ReactElement {
  useHomeAgents()
  const preferences = useProjectsStore((s) => s.preferences)
  const projects = useProjectsStore((s) => s.projects)
  const now = useHomeClock()
  return (
    <section className={styles.home}>
      <HomeBackdrop
        reducedMotion={preferences.motionPreference === 'reduced'}
        theme={preferences.uiTheme}
      />
      <div className={styles.heroStage} data-home-hero>
        <HomeHero now={now} recentProjects={projects} />
        <HomeContinue now={now.getTime()} />
        <SetupWalkthrough />
      </div>
      <HomeFooter className={styles.footer} />
    </section>
  )
}
