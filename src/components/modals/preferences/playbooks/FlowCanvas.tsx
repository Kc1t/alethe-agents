import { Maximize2, Minus, Plus } from 'lucide-react'
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

import { fitView, type FlowGraph, type View, zoomAt } from '../../../../lib/playbooks/graph'
import { type Point } from '../../../../lib/playbooks/state'
import { usePlaybooks } from './context'
import { Decision, Edge, End, Entry, Role } from './FlowNodes'
import { ghostParts } from './ghostParts'
import playbooksStyles from './Playbooks.module.css'

export { Decision, End, Role } from './FlowNodes'

type Drag =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number; moved: boolean }
  | { kind: 'node'; id: string; ox: number; oy: number; sx: number; sy: number; moved: boolean }

export function FlowCanvas({
  graph,
  fitKey,
  pulse,
  reserved,
  onMove,
}: {
  graph: FlowGraph
  fitKey: string
  pulse: number
  reserved: boolean
  onMove: (id: string, position: Point) => void
}) {
  const { s, t, select } = usePlaybooks()
  const gridId = `playbooks-grid-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const svgRef = useRef<SVGSVGElement>(null)
  const graphRef = useRef(graph)
  graphRef.current = graph
  const [view, setView] = useState<View | null>(null)
  const viewRef = useRef(view)
  viewRef.current = view
  const drag = useRef<Drag | null>(null)
  const [panning, setPanning] = useState(false)

  useLayoutEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const fit = () => {
      const rect = svg.getBoundingClientRect()
      if (rect.width && rect.height)
        setView(
          fitView(graphRef.current, rect.width, rect.height, reserved ? rect.height * 0.45 : 0),
        )
    }
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fit)
    observer.observe(svg)
    return () => observer.disconnect()
  }, [fitKey, reserved])

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const onWheel = (event: WheelEvent) => {
      const current = viewRef.current
      if (!current) return
      event.preventDefault()
      const rect = svg.getBoundingClientRect()
      setView(
        zoomAt(
          current,
          event.clientX - rect.left,
          event.clientY - rect.top,
          current.k * Math.exp(-event.deltaY * 0.0015),
        ),
      )
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [])

  const toWorld = (clientX: number, clientY: number): [number, number] => {
    const rect = svgRef.current?.getBoundingClientRect()
    const current = viewRef.current
    if (!rect || !current) return [0, 0]
    return [
      (clientX - rect.left - current.x) / current.k,
      (clientY - rect.top - current.y) / current.k,
    ]
  }

  const zoomBy = (factor: number) => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect || !view) return
    setView(zoomAt(view, rect.width / 2, rect.height / 2, view.k * factor))
  }

  const right = Math.max(...graph.nodes.map((n) => n.x + n.w))
  let lane = 0
  const links: ReactNode[] = []
  const nodes: ReactNode[] = []
  graph.nodes.forEach((n) => {
    if (n.type === 'role') nodes.push(<Role key={n.id} n={n} graph={graph} />)
    else if (n.type === 'ghost') {
      const [link, card] = ghostParts(n, graph, s, t)
      links.push(link)
      nodes.push(card)
    } else if (n.type === 'decision') nodes.push(<Decision key={n.id} n={n} graph={graph} />)
    else if (n.type === 'entry') nodes.push(<Entry key={n.id} n={n} />)
    else if (n.type === 'end') nodes.push(<End key={n.id} n={n} graph={graph} />)
  })

  return (
    <>
      <svg
        ref={svgRef}
        className={
          panning ? `${playbooksStyles.canvas} ${playbooksStyles.panning}` : playbooksStyles.canvas
        }
        role="img"
        aria-label={t('playbooks.canvasLabel')}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          const target = (event.target as Element).closest('[data-node]')
          const id = target?.getAttribute('data-node')
          const node = id ? graph.byId[id] : null
          if (node) {
            const [wx, wy] = toWorld(event.clientX, event.clientY)
            drag.current = {
              kind: 'node',
              id: node.id,
              ox: wx - node.x,
              oy: wy - node.y,
              sx: event.clientX,
              sy: event.clientY,
              moved: false,
            }
          } else if (view) {
            drag.current = {
              kind: 'pan',
              sx: event.clientX,
              sy: event.clientY,
              vx: view.x,
              vy: view.y,
              moved: false,
            }
            setPanning(true)
          }
        }}
        onPointerMove={(event) => {
          const current = drag.current
          if (!current) return
          if (Math.hypot(event.clientX - current.sx, event.clientY - current.sy) > 3)
            current.moved = true
          if (!current.moved) return
          if (current.kind === 'pan') {
            const { vx, vy, sx, sy } = current
            setView((previous) =>
              previous
                ? { ...previous, x: vx + event.clientX - sx, y: vy + event.clientY - sy }
                : previous,
            )
          } else {
            const [wx, wy] = toWorld(event.clientX, event.clientY)
            onMove(current.id, {
              x: Math.round((wx - current.ox) / 10) * 10,
              y: Math.round((wy - current.oy) / 10) * 10,
            })
          }
        }}
        onPointerUp={() => {
          const current = drag.current
          if (current && !current.moved) select(current.kind === 'node' ? current.id : null)
          drag.current = null
          setPanning(false)
        }}
      >
        <defs>
          <pattern
            id={gridId}
            width={20}
            height={20}
            patternUnits="userSpaceOnUse"
            patternTransform={view ? `translate(${view.x} ${view.y}) scale(${view.k})` : undefined}
          >
            <circle className={playbooksStyles.gridDot} cx={1} cy={1} r={1} />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${gridId})`} />
        {view ? (
          <g key={pulse} transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            <g>
              {graph.edges.map((edge, i) =>
                edge.from === 'start' ? null : (
                  <Edge
                    key={i}
                    edge={edge}
                    on={graph.sim.edgeOn.has(i)}
                    graph={graph}
                    laneX={right + 40 + (edge.lane ? lane++ * 14 : 0)}
                  />
                ),
              )}
            </g>
            <g>{links}</g>
            <g className={playbooksStyles.nodes}>{nodes}</g>
          </g>
        ) : null}
      </svg>
      <div className={playbooksStyles.zoom}>
        <button
          type="button"
          aria-label={t('playbooks.zoomIn')}
          title={t('playbooks.zoomIn')}
          onClick={() => zoomBy(1.2)}
        >
          <Plus size={13} />
        </button>
        <button
          type="button"
          aria-label={t('playbooks.zoomOut')}
          title={t('playbooks.zoomOut')}
          onClick={() => zoomBy(1 / 1.2)}
        >
          <Minus size={13} />
        </button>
        <button
          type="button"
          aria-label={t('playbooks.fit')}
          title={t('playbooks.fit')}
          onClick={() => {
            const rect = svgRef.current?.getBoundingClientRect()
            if (rect)
              setView(fitView(graph, rect.width, rect.height, reserved ? rect.height * 0.45 : 0))
          }}
        >
          <Maximize2 size={12} />
        </button>
      </div>
    </>
  )
}
