import { type RefObject, useEffect } from 'react'

import { SQUARE_LOGOS } from '../HomeView/homeSquares.constants'
import { BOOT_ENTRANCE_DELAY_MS } from './bootScreen.constants'
import { type BootSquare, bootSquares, squaresAside } from './bootSquares'
import { squareLook, STILL_LOOK } from './bootWave'
import { type BootLogos, drawBootWave } from './drawBootWave'

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

/** A canvas draws images only, so the logos drawn as inline SVG become one. */
function logoImage(icon: Element | undefined, color: string): HTMLImageElement | null {
  if (icon instanceof HTMLImageElement) return icon
  if (!(icon instanceof SVGSVGElement)) return null
  const copy = icon.cloneNode(true) as SVGSVGElement
  copy.style.color = color
  const image = new Image()
  image.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`
  return image
}

function readLogos(icons: HTMLElement, color: string): BootLogos {
  return new Map(
    SQUARE_LOGOS.flatMap((logo, index) => {
      const image = logoImage(icons.children[index], color)
      return image ? [[logo, image] as const] : []
    }),
  )
}

/**
 * Draws the wave on the canvas while it is on the page. One canvas instead of an element for each
 * square: hundreds of animated elements made the app take longer to open. `icons` holds the logos
 * in the order of SQUARE_LOGOS, and the canvas's own `fill` and `stroke` give the colors.
 */
export function useBootWave(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  iconsRef: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || !iconsRef.current) return
    const style = getComputedStyle(canvas)
    const logos = readLogos(iconsRef.current, style.color)
    const paint = { square: style.fill, light: style.stroke, logos }
    const still = window.matchMedia(REDUCED_MOTION).matches
    const start = performance.now()
    let squares: BootSquare[] = []
    let frame = 0

    const fitWindow = () => {
      const width = Math.round(window.innerWidth * window.devicePixelRatio)
      const height = Math.round(window.innerHeight * window.devicePixelRatio)
      if (squares.length > 0 && canvas.width === width && canvas.height === height) return
      canvas.width = width
      canvas.height = height
      squares = bootSquares(squaresAside(window.innerWidth), squaresAside(window.innerHeight))
    }
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const elapsed = performance.now() - start
      if (elapsed < BOOT_ENTRANCE_DELAY_MS) return
      fitWindow()
      const lookOf = still ? () => STILL_LOOK : (s: BootSquare) => squareLook(elapsed - s.delayMs)
      drawBootWave(context, squares, lookOf, paint, window.devicePixelRatio)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [canvasRef, iconsRef])
}
