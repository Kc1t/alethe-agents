import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import { type Point2, type View, zoomAt } from '../../../../lib/playbooks/graph'

const WHEEL_ZOOM_RATE = 0.0015

export type CanvasViewport = {
  view: View | null
  show: (next: View) => void
  panTo: (x: number, y: number) => void
  zoomBy: (factor: number) => void
  toWorld: (clientX: number, clientY: number) => Point2 | null
  latestView: () => View | null
}

export function useCanvasViewport(svgRef: RefObject<SVGSVGElement>): CanvasViewport {
  const [view, setView] = useState<View | null>(null)
  const latest = useRef<View | null>(null)
  const frame = useRef<number | null>(null)

  const schedule = useCallback(() => {
    if (frame.current !== null) return
    frame.current = requestAnimationFrame(() => {
      frame.current = null
      // A plain setView here would only be painted on the next frame.
      flushSync(() => setView(latest.current))
    })
  }, [])

  const show = useCallback((next: View): void => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current)
      frame.current = null
    }
    latest.current = next
    setView(next)
  }, [])

  const panTo = useCallback(
    (x: number, y: number): void => {
      const current = latest.current
      if (!current) return
      latest.current = { k: current.k, x, y }
      schedule()
    },
    [schedule],
  )

  const zoomBy = useCallback(
    (factor: number): void => {
      const rect = svgRef.current?.getBoundingClientRect()
      const current = latest.current
      if (!rect || !current) return
      show(zoomAt(current, rect.width / 2, rect.height / 2, current.k * factor))
    },
    [svgRef, show],
  )

  const toWorld = useCallback(
    (clientX: number, clientY: number): Point2 | null => {
      const rect = svgRef.current?.getBoundingClientRect()
      const current = latest.current
      if (!rect || !current) return null
      return [
        (clientX - rect.left - current.x) / current.k,
        (clientY - rect.top - current.y) / current.k,
      ]
    },
    [svgRef],
  )

  const latestView = useCallback((): View | null => latest.current, [])

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const onWheel = (event: WheelEvent) => {
      const current = latest.current
      if (!current) return
      event.preventDefault()
      const rect = svg.getBoundingClientRect()
      latest.current = zoomAt(
        current,
        event.clientX - rect.left,
        event.clientY - rect.top,
        current.k * Math.exp(-event.deltaY * WHEEL_ZOOM_RATE),
      )
      schedule()
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [svgRef, schedule])

  useEffect(
    () => () => {
      if (frame.current !== null) {
        cancelAnimationFrame(frame.current)
        frame.current = null
      }
    },
    [],
  )

  return { view, show, panTo, zoomBy, toWorld, latestView }
}
