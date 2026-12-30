import { type AnimationEvent, useRef, useState } from 'react'

import { currentBootTheme } from '../../lib/appearance/bootAppearance'
import { useT } from '../../lib/i18n'
import { useProjectsStore } from '../../stores/projectsStore'
import { SQUARE_LOGO_PX, SQUARE_LOGOS } from '../HomeView/homeSquares.constants'
import { AgentIcon } from '../icons/AgentIcons'
import { BOOT_ENTRANCE_DELAY_MS } from './bootScreen.constants'
import styles from './BootScreen.module.css'
import { useBootWave } from './useBootWave'

const ENTRANCE_STYLE = { animationDelay: `${BOOT_ENTRANCE_DELAY_MS}ms` }

/** What shows while the workspace loads: Home's squares fill the window and light up in a wave. */
export function BootScreen() {
  const t = useT()
  const ready = useProjectsStore((state) => state.hydrated)
  const [theme] = useState(() => currentBootTheme())
  const [gone, setGone] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const iconsRef = useRef<HTMLDivElement>(null)
  useBootWave(canvasRef, iconsRef)
  if (gone) return null

  // The only animation of the screen itself is the way out; the canvas's event bubbles up here.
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
      <canvas ref={canvasRef} className={styles.wave} style={ENTRANCE_STYLE} />
      <div ref={iconsRef} hidden>
        {SQUARE_LOGOS.map((logo) => (
          <AgentIcon key={logo} type={logo} size={SQUARE_LOGO_PX} theme={theme} />
        ))}
      </div>
    </div>
  )
}
