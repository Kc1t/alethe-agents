import { type CSSProperties, memo, type ReactElement, useState } from 'react'

import type { Theme } from '../../lib/types'
import { SQUARE_LOGO_PX, SQUARE_PITCH_PX, SQUARE_SIZE_PX } from '../HomeView/homeSquares.constants'
import { AgentIcon } from '../icons/AgentIcons'
import { type BootSquare, bootSquares, squaresAside } from './bootSquares'
import styles from './BootWave.module.css'

type SquareStyle = CSSProperties & { '--boot-delay': string }

function squareStyle({ x, y, delayMs, strength }: BootSquare): SquareStyle {
  return {
    left: `calc(50% + ${x * SQUARE_PITCH_PX - SQUARE_SIZE_PX / 2}px)`,
    top: `calc(50% + ${y * SQUARE_PITCH_PX - SQUARE_SIZE_PX / 2}px)`,
    opacity: strength,
    '--boot-delay': `${delayMs}ms`,
  }
}

// Sized for the whole screen once, so a resize while it loads never rebuilds the wave
function screenSquares(): BootSquare[] {
  const width = Math.max(window.innerWidth, window.screen.width)
  const height = Math.max(window.innerHeight, window.screen.height)
  return bootSquares(squaresAside(width), squaresAside(height))
}

export const BootWave = memo(function BootWave({ theme }: { theme: Theme }): ReactElement {
  const [squares] = useState(screenSquares)
  return (
    <div className={styles.wave} aria-hidden>
      {squares.map((square) => (
        <span key={`${square.x}:${square.y}`} className={styles.cell} style={squareStyle(square)}>
          <span className={styles.square}>
            <span className={styles.light} />
            {square.logo ? (
              <span className={styles.logo}>
                <AgentIcon type={square.logo} size={SQUARE_LOGO_PX} theme={theme} />
              </span>
            ) : null}
          </span>
        </span>
      ))}
    </div>
  )
})
