import { type ReactElement, useRef, useState } from 'react'

import { usePrefersReducedMotion } from '../../../hooks/usePrefersReducedMotion'
import { useT } from '../../../lib/i18n'
import { SHOWN_RELEASES } from '../../../lib/platform/changelogData'
import { useChatStore } from '../../../stores/chatStore'
import { useHomeLearnStore } from '../../../stores/homeLearnStore'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useTerminalsStore } from '../../../stores/terminalsStore'
import { useUiStore } from '../../../stores/uiStore'
import { homeProjects } from '../homeProjects'
import { useNeedsFirstAgent } from '../useHomeAgents'
import styles from './HomeScene.module.css'
import { chooseMood, FINISHED_RECENT_MS, hasUnopenedNews } from './sceneModel'
import { useCharacter } from './useCharacter'

type Props = { now: Date }
export function HomeScene({ now }: Props): ReactElement {
  const t = useT()
  const canvas = useRef<HTMLCanvasElement>(null)
  const reduced = usePrefersReducedMotion()
  const projects = useProjectsStore((s) => s.projects)
  const noAgent = useNeedsFirstAgent()
  const conversations = useChatStore((s) => s.conversations)
  const approvals = useChatStore((s) => s.approvals)
  const live = useChatStore((s) => s.live)
  const runtime = useTerminalsStore((s) => s.byPtyId)
  const [openedAt] = useState(() => Date.now())
  const rows = homeProjects(projects, runtime, conversations, approvals, live)
  const pose = chooseMood({
    typing: false,
    noAgent,
    waiting: rows.some((row) => row.status === 'waiting'),
    finished: rows.some(
      (row) =>
        row.status === 'finished' && row.at > openedAt && Date.now() - row.at < FINISHED_RECENT_MS,
    ),
    hour: now.getHours(),
  })
  const version = SHOWN_RELEASES[0]?.version
  const openedVersion = useHomeLearnStore((s) => s.openedVersion)
  const unread = hasUnopenedNews(openedVersion, version, projects.length > 0)
  useCharacter(canvas, pose, reduced, unread)
  const openLearn = (): void => {
    useUiStore.getState().openModal_('learnAlethe', { news: unread })
    if (version) useHomeLearnStore.getState().markOpened(version)
  }
  return (
    <>
      <span className={styles.character}>
        <canvas ref={canvas} width={30} height={30} aria-hidden="true" />
      </span>
      <button
        className={styles.hit}
        data-home-character-hit
        aria-label={t('home.learnAlethe')}
        title={t('home.learnAlethe')}
        onClick={openLearn}
      />
    </>
  )
}
