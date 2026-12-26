import { Flame, FolderPlus, TerminalSquare } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { formatHomeDate, getGreeting } from '../../lib/greeting'
import { useT } from '../../lib/i18n'
import { getFirstName, getProfileImageUrl, getProfileInitial } from '../../lib/projects/profile'
import type { Project } from '../../lib/types'
import { getCachedActivity } from '../../lib/usage/activityCache'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { Avatar } from '../ui/Avatar'
import { computeStreak } from './activityStreak'
import styles from './HomeHero.module.css'
import { HomePlayerDock } from './HomePlayerDock'
import { HomeQuickLaunch } from './HomeQuickLaunch'

type Props = {
  className: string
  now: Date
  recentProjects: Project[]
  onNewTerminal: () => void
}

/** The top of Home: streak, avatar and greeting, the quick launch prompt and the main actions. */
export function HomeHero({ className, now, recentProjects, onNewTerminal }: Props) {
  const t = useT()
  const language = useProjectsStore((s) => s.preferences.language)
  const preferences = useProjectsStore((s) => s.preferences)
  const openModal = useUiStore((s) => s.openModal_)
  const [activityStreak, setActivityStreak] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    const loadStreak = async () => {
      try {
        const days = await getCachedActivity(91)
        if (!cancelled) setActivityStreak(computeStreak(days))
      } catch {
        if (!cancelled) setActivityStreak(0)
      }
    }
    void loadStreak()
    return () => {
      cancelled = true
    }
  }, [])

  const greeting = useMemo(() => getGreeting(now, language), [now, language])
  const dateStr = useMemo(() => formatHomeDate(now, language), [now, language])
  const displayName = preferences.displayName
  const firstName = getFirstName(displayName)
  const firstNameLower = firstName.toLowerCase()
  const avatarUrl = getProfileImageUrl(preferences)
  const initial = getProfileInitial(displayName)

  return (
    <section className={className} data-home-hero>
      <div className={styles.identity}>
        <div className={styles.identityMedia}>
          <div
            className={styles.streakBubble}
            title={
              activityStreak === null ? undefined : t('activity.streak', { n: activityStreak })
            }
            aria-label={
              activityStreak === null ? undefined : t('activity.streak', { n: activityStreak })
            }
          >
            <span className={styles.streakFlame} aria-hidden="true">
              <Flame size={11} />
            </span>
            <strong>{activityStreak ?? '–'}</strong>
          </div>
          <Avatar key={avatarUrl} src={avatarUrl} initial={initial} className={styles.avatar} />
          <HomePlayerDock />
        </div>
        <div className={styles.heroCopy}>
          <h1 className={styles.greeting}>
            {greeting}, {firstNameLower}.
          </h1>
          <div className={styles.date}>{dateStr}</div>
        </div>
      </div>

      <HomeQuickLaunch recentProjects={recentProjects} />

      <div className={styles.heroFooter}>
        <div className={styles.heroActions}>
          <button type="button" className={styles.heroSecondaryAction} onClick={onNewTerminal}>
            <TerminalSquare size={14} />
            {t('home.newTerminal')}
          </button>
          <button
            type="button"
            className={styles.heroSecondaryAction}
            onClick={() => openModal('newProject')}
          >
            <FolderPlus size={14} />
            {t('home.newProject')}
          </button>
        </div>
      </div>
    </section>
  )
}
