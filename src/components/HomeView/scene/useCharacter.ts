import { type RefObject, useEffect } from 'react'

import { isLightTheme, useAppliedTheme } from '../../../lib/appearance/themes'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import sprite from './alethe.json'
import { TYPING_GRACE_MS } from './sceneModel'

export type Pose = keyof typeof sprite.clips
const FRAME_MS = 110
const WAVE_TICKS = 26
const WAVE_PERIOD = 190
const BLINK_PERIOD = 38
const LIGHT_OUTLINE = '#4b4470'
const PIXEL_Z = ['###', '  #', ' # ', '#  ', '###']
export function useCharacter(
  canvas: RefObject<HTMLCanvasElement | null>,
  pose: Pose,
  reduced: boolean,
  unread: boolean,
): void {
  const theme = useProjectsStore((s) => s.preferences.uiTheme)
  const light = isLightTheme(useAppliedTheme(theme))
  const active = useUiStore((s) => s.activeView === 'home')
  useEffect(() => {
    // Paint directly to the canvas and stop scheduling while Home or the document is hidden.
    let tick = 0
    let typingUntil = 0
    let timer: ReturnType<typeof setInterval> | undefined
    const paint = (): void => {
      const context = canvas.current?.getContext('2d')
      if (!context) return
      const css = getComputedStyle(document.documentElement)
      const bg = css.getPropertyValue('--bg').trim()
      const mood = Date.now() < typingUntil ? 'look' : pose
      const current =
        mood === 'wave' && tick % WAVE_PERIOD >= WAVE_TICKS
          ? tick % BLINK_PERIOD < 2
            ? 'blink'
            : 'sit'
          : mood
      const clips = sprite.clips[current]
      const frame =
        clips[
          reduced
            ? 0
            : Math.floor(tick / (current === 'sit' ? 3 : current === 'sleep' ? 15 : 1)) %
              clips.length
        ]
      context.clearRect(0, 0, 30, 30)
      const ink: Record<string, string> = sprite.ink
      frame.split('/').forEach((row, y) =>
        [...row].forEach((point, x) => {
          if (point === '.') return
          context.fillStyle = ink[point] ?? (light ? LIGHT_OUTLINE : bg)
          context.fillRect(4 + sprite.w - 1 - x, 25 - sprite.seat + y, 1, 1)
        }),
      )
      if (unread) {
        context.fillStyle = css.getPropertyValue('--fg').trim()
        context.fillRect(4, 2, 5, 8)
        context.fillRect(3, 3, 7, 6)
        context.fillRect(9, 9, 2, 2)
        context.fillStyle = bg
        context.fillRect(6, 3, 1, 3)
        context.fillRect(6, 7, 1, 1)
      }
      if (mood === 'sleep') {
        context.fillStyle = css.getPropertyValue('--fg-muted').trim()
        for (let n = 0; n < 3; n++) {
          const progress = reduced ? n / 3 : (tick / 34 + n / 3) % 1
          context.globalAlpha = Math.min(1, progress * 6, (1 - progress) * 3)
          PIXEL_Z.forEach((row, y) =>
            [...row].forEach((point, x) => {
              if (point === '#')
                context.fillRect(
                  17 + Math.round(progress * 7) + x,
                  10 - Math.round(progress * 10) + y,
                  1,
                  1,
                )
            }),
          )
        }
        context.globalAlpha = 1
      }
      tick++
    }
    const schedule = (): void => {
      clearInterval(timer)
      if (!active || document.hidden) return
      paint()
      if (!reduced) timer = setInterval(paint, FRAME_MS)
    }
    const input = (event: Event): void => {
      if (!(event.target instanceof Element) || !event.target.closest('[data-home-prompt]')) return
      typingUntil = Date.now() + TYPING_GRACE_MS
      if (reduced) paint()
    }
    document.addEventListener('input', input)
    document.addEventListener('visibilitychange', schedule)
    schedule()
    return () => {
      clearInterval(timer)
      document.removeEventListener('input', input)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [active, canvas, pose, reduced, unread, light])
}
