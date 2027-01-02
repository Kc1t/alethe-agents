import { type AnimationEvent, useState } from 'react'

import { currentBootTheme } from '../../lib/appearance/bootAppearance'
import { useT } from '../../lib/i18n'
import { useProjectsStore } from '../../stores/projectsStore'
import { BOOT_MIN_VISIBLE_MS } from './bootScreen.constants'
import styles from './BootScreen.module.css'
import { BootWave } from './BootWave'
import { useMinimumElapsed } from './useMinimumElapsed'

/** What shows while the workspace loads: Home's squares fill the window and light up in a wave. */
export function BootScreen() {
  const t = useT()
  const hydrated = useProjectsStore((state) => state.hydrated)
  const shownLongEnough = useMinimumElapsed(BOOT_MIN_VISIBLE_MS)
  const ready = hydrated && shownLongEnough
  const [theme] = useState(() => currentBootTheme())
  const [gone, setGone] = useState(false)
  if (gone) return null

  // The only animation of the screen itself is the way out; the wave's events bubble up here.
  const handleAnimationEnd = (event: AnimationEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) setGone(true)
  }

  return (
    <div
      className={styles.boot}
      role="status"
      aria-label={t('loading.initializing')}
      aria-hidden={ready || undefined}
      data-leaving={ready || undefined}
      onAnimationEnd={handleAnimationEnd}
    >
      <BootWave theme={theme} />
    </div>
  )
}
