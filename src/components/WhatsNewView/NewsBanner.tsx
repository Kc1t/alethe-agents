import { useEffect, useRef } from 'react'

import { playWelcomeScene } from '../../lib/onboarding/welcomeScene/play'
import { mixColors } from '../../lib/onboarding/welcomeScene/sprites'
import { useProjectsStore } from '../../stores/projectsStore'
import styles from './WhatsNewView.module.css'

/** Any CSS color as #rrggbb, which is what the scene mixes. */
function toHex(canvas: HTMLCanvasElement, color: string, fallback: string): string {
  const context = canvas.getContext('2d')
  if (!context) return fallback
  context.fillStyle = fallback
  context.fillStyle = color
  const hex = String(context.fillStyle)
  return hex.startsWith('#') ? hex : fallback
}

/** Alethe crossing her own name, in the colors of the theme. */
export function NewsBanner() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const theme = useProjectsStore((s) => s.preferences.uiTheme)
  useEffect(() => {
    if (!canvas.current) return
    const style = getComputedStyle(canvas.current)
    const background = toHex(canvas.current, style.backgroundColor, '#101114')
    const text = toHex(canvas.current, style.color, '#f3f4f6')
    const scene = playWelcomeScene(canvas.current, {
      background,
      text,
      accent: '#8b83f0',
      deep: '#5a51c9',
      dim: mixColors(background, text, 0.3),
      faint: mixColors(background, text, 0.18),
    })
    return () => scene.dispose()
  }, [theme])
  return <canvas ref={canvas} className={styles.banner} role="img" aria-label="Alethe" />
}
