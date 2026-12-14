import {
  type Dispatch,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import {
  type BoardGraph,
  fitView,
  type ViewTransform,
  zoomAt,
} from '../../lib/orchestrator/orchestratorGraph'
import { shouldAutoFit } from '../../lib/orchestrator/orchestratorViewPolicy'

const IDENTITY_VIEW: ViewTransform = { scale: 1, x: 0, y: 0 }

export type BoardViewport = {
  board: MutableRefObject<HTMLDivElement | null>
  world: MutableRefObject<HTMLDivElement | null>
  moved: MutableRefObject<boolean>
  pointerOverBoard: MutableRefObject<boolean>
  fitNextLayout: MutableRefObject<boolean>
  graphRef: MutableRefObject<BoardGraph>
  view: ViewTransform
  setView: Dispatch<SetStateAction<ViewTransform>>
  panning: boolean
  viewport: () => { width: number; height: number }
  fit: () => void
  startPan: (event: ReactPointerEvent<HTMLDivElement>) => void
  movePan: (event: ReactPointerEvent<HTMLDivElement>) => void
  endPan: (event: ReactPointerEvent<HTMLDivElement>) => void
  zoomBy: (factor: number) => void
}

/** Pans, zooms and fits the board canvas to the graph it shows. */
export function useBoardViewport(graph: BoardGraph, activeKey: string | null): BoardViewport {
  const [view, setView] = useState<ViewTransform>(IDENTITY_VIEW)
  const [panning, setPanning] = useState(false)
  const board = useRef<HTMLDivElement | null>(null)
  const world = useRef<HTMLDivElement | null>(null)
  const pan = useRef<{ id: number; x: number; y: number } | null>(null)
  const moved = useRef(false)
  const pointerOverBoard = useRef(false)
  const fitNextLayout = useRef(false)

  const viewport = useCallback(() => {
    const element = board.current
    return { width: element?.clientWidth ?? 0, height: element?.clientHeight ?? 0 }
  }, [])

  const graphRef = useRef(graph)
  graphRef.current = graph

  const fit = useCallback(() => {
    setView(fitView(graphRef.current, viewport()))
  }, [viewport])

  useLayoutEffect(() => {
    const forced = fitNextLayout.current
    fitNextLayout.current = false
    if (!shouldAutoFit(moved.current, pointerOverBoard.current, forced)) return
    fit()
  }, [activeKey, graph.width, graph.height, fit])

  const hasBoard = graph.width > 0
  useEffect(() => {
    const element = board.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      moved.current = true
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const rect = element.getBoundingClientRect()
      setView((prev) =>
        zoomAt(prev, Math.exp(-event.deltaY / 400), {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        }),
      )
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [hasBoard])

  useEffect(() => {
    const element = board.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (shouldAutoFit(moved.current, pointerOverBoard.current)) fit()
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [hasBoard, fit])

  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    if (event.target !== board.current && event.target !== world.current) return
    pan.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
    moved.current = true
    setPanning(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const movePan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = pan.current
    if (!active || active.id !== event.pointerId) return
    const dx = event.clientX - active.x
    const dy = event.clientY - active.y
    active.x = event.clientX
    active.y = event.clientY
    setView((prev) => ({ ...prev, x: prev.x + dx, y: prev.y + dy }))
  }

  const endPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (pan.current?.id !== event.pointerId) return
    pan.current = null
    setPanning(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const zoomBy = (factor: number) => {
    const size = viewport()
    moved.current = true
    setView((prev) => zoomAt(prev, factor, { x: size.width / 2, y: size.height / 2 }))
  }

  return {
    board,
    world,
    moved,
    pointerOverBoard,
    fitNextLayout,
    graphRef,
    view,
    setView,
    panning,
    viewport,
    fit,
    startPan,
    movePan,
    endPan,
    zoomBy,
  }
}
