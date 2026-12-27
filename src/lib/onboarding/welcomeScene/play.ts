import { createCrossing, type Scene } from './crossing'
import { clamp, SCENE_FONT } from './glyphs'
import { createStage, type SceneColors, type Stage } from './stage'

export type WelcomeScene = { setBusy: (busy: boolean) => void; dispose: () => void }

const FRAME_MS = 40
/** Enough for everyone to be awake, for who asked the system for less motion. */
const STILL_AT = 3.6

/** Nothing moves while nobody can see it. */
function isSeen(canvas: HTMLCanvasElement): boolean {
  if (document.hidden || !document.hasFocus()) return false
  // The workspace stays mounted, unpainted, behind the other pages; only this call notices that
  return canvas.checkVisibility?.({ visibilityProperty: true }) ?? canvas.offsetParent !== null
}

/** Plays the welcome on a canvas until it is disposed. */
export function playWelcomeScene(canvas: HTMLCanvasElement, colors: SceneColors): WelcomeScene {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  let stage: Stage | null = null
  let scene: Scene | null = null
  let busy = false
  let disposed = false
  let request = 0
  let lastFrame = 0

  const draw = (seconds: number) => {
    if (!stage || !scene) return
    stage.time += seconds
    stage.rush += ((busy ? 1 : 0) - stage.rush) * 0.06
    stage.flow += seconds * (1 + stage.rush * 2.2)
    canvas.getContext('2d')?.clearRect(0, 0, stage.width, stage.height)
    scene.draw()
  }

  /** Starts over when the terminal changed size. */
  const prepare = (): boolean => {
    if (stage?.width === canvas.clientWidth && stage.height === canvas.clientHeight) return false
    stage = createStage(canvas, colors)
    scene = stage && createCrossing(stage)
    return stage !== null
  }

  const frame = (now: number) => {
    if (disposed) return
    request = requestAnimationFrame(frame)
    if (now - lastFrame < FRAME_MS || (stage && !isSeen(canvas))) return
    const seconds = clamp((now - lastFrame) / 1000, 0, 0.1)
    lastFrame = now
    const isNew = prepare()
    if (!calm) draw(seconds)
    else if (isNew)
      for (let time = 0; time < STILL_AT; time += FRAME_MS / 1000) draw(FRAME_MS / 1000)
  }

  const onPointerMove = (event: PointerEvent) => {
    if (!stage || calm) return
    const box = canvas.getBoundingClientRect()
    const zoom = box.width / stage.width || 1
    const x = (event.clientX - box.left) / zoom
    const y = (event.clientY - box.top) / zoom
    const inside = x > 0 && y > 0 && x < stage.width && y < stage.height
    stage.pointer = inside ? { x, y } : null
    if (inside) scene?.touch(x, y)
  }

  window.addEventListener('pointermove', onPointerMove)
  void document.fonts
    ?.load(`700 12px ${SCENE_FONT}`)
    .catch(() => undefined)
    .then(() => {
      if (!disposed) request = requestAnimationFrame(frame)
    })

  return {
    setBusy: (value) => {
      busy = value
    },
    dispose: () => {
      disposed = true
      cancelAnimationFrame(request)
      window.removeEventListener('pointermove', onPointerMove)
    },
  }
}
