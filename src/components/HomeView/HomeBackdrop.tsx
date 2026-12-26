import { type CSSProperties, memo, useRef } from 'react'

import type { Theme } from '../../lib/types'
import { AgentIcon } from '../icons/AgentIcons'
import styles from './HomeBackdrop.module.css'
import { homeSquares, squareKey } from './homeSquares'
import { SQUARE_LOGO_PX, SQUARE_PITCH_PX, SQUARE_SIZE_PX } from './homeSquares.constants'
import { useHomeSquares } from './useHomeSquares'

const SQUARES = homeSquares()

const GRID_STYLE = {
  '--square-size': `${SQUARE_SIZE_PX}px`,
  '--square-pitch': `${SQUARE_PITCH_PX}px`,
} as CSSProperties

type Props = {
  reducedMotion: boolean
  theme: Theme
}

/** The squares with agent logos behind the top of Home. */
export const HomeBackdrop = memo(function HomeBackdrop({ reducedMotion, theme }: Props) {
  const gridRef = useRef<HTMLDivElement | null>(null)
  useHomeSquares(gridRef, reducedMotion)
  return (
    <div className={styles.homeBackdrop} aria-hidden="true">
      <div ref={gridRef} className={styles.squares} style={GRID_STYLE}>
        {SQUARES.map(({ x, y, logo }) => (
          <span
            key={squareKey(x, y)}
            className={styles.square}
            data-x={x}
            data-y={y}
            data-logo={logo}
            style={{ '--x': x, '--y': y } as CSSProperties}
          >
            <span className={styles.logo}>
              <AgentIcon type={logo} size={SQUARE_LOGO_PX} theme={theme} />
            </span>
          </span>
        ))}
      </div>
    </div>
  )
})
