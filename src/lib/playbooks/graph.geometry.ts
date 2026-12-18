import type { Box, FlowEdge, FlowGraph, Side } from './graph.types'

export type Point2 = [number, number]

export function port(n: Box, side: Side): Point2 {
  if (side === 'top') return [n.cx, n.y]
  if (side === 'bottom') return [n.cx, n.y + n.h]
  if (side === 'left') return [n.x, n.cy]
  return [n.x + n.w, n.cy]
}

const f = (n: number) => Math.round(n * 10) / 10

export function rounded(points: Point2[], radius = 26): string {
  let d = `M${f(points[0][0])} ${f(points[0][1])}`
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i - 1]
    const [x, y] = points[i]
    const [nx, ny] = points[i + 1]
    const inLen = Math.hypot(x - px, y - py)
    const outLen = Math.hypot(nx - x, ny - y)
    const r = Math.min(radius, inLen / 2, outLen / 2)
    const ax = x - ((x - px) / (inLen || 1)) * r
    const ay = y - ((y - py) / (inLen || 1)) * r
    const bx = x + ((nx - x) / (outLen || 1)) * r
    const by = y + ((ny - y) / (outLen || 1)) * r
    d += ` L${f(ax)} ${f(ay)} Q${f(x)} ${f(y)} ${f(bx)} ${f(by)}`
  }
  const [lx, ly] = points[points.length - 1]
  return `${d} L${f(lx)} ${f(ly)}`
}

export function route(e: FlowEdge, graph: FlowGraph, laneX: number): Point2[] {
  const a = graph.byId[e.from]
  const b = graph.byId[e.to]
  const p1 = port(a, e.fromSide)
  const p2 = port(b, e.toSide)
  if (e.lane) {
    const [bx, by] = port(a, 'bottom')
    const below = by + 26
    return [[bx, by], [bx, below], [laneX, below], [laneX, p2[1]], p2]
  }
  if (e.fromSide === 'bottom' && e.toSide === 'right') return [p1, [p1[0], p2[1]], p2]
  if (e.fromSide === 'right' && e.toSide === 'bottom') return [p1, [p2[0], p1[1]], p2]
  if (e.fromSide === 'top' && e.toSide === 'top') {
    const top = Math.min(p1[1], p2[1]) - 36
    return [p1, [p1[0], top], [p2[0], top], p2]
  }
  if (e.fromSide === 'right' && e.toSide === 'left') {
    if (Math.abs(p1[1] - p2[1]) < 1) return [p1, p2]
    const mid = (p1[0] + p2[0]) / 2
    return [p1, [mid, p1[1]], [mid, p2[1]], p2]
  }
  if (Math.abs(p1[0] - p2[0]) < 1) return [p1, p2]
  const turn = p2[1] - 34
  return [p1, [p1[0], turn], [p2[0], turn], p2]
}

export function arrowHead(points: Point2[]): string {
  const [x, y] = points[points.length - 1]
  const [px, py] = points[points.length - 2]
  const angle = Math.atan2(y - py, x - px)
  const size = 8
  const spread = 4.5
  const bx = x - size * Math.cos(angle)
  const by = y - size * Math.sin(angle)
  return `M${f(x)} ${f(y)} L${f(bx + spread * Math.sin(angle))} ${f(by - spread * Math.cos(angle))} L${f(bx - spread * Math.sin(angle))} ${f(by + spread * Math.cos(angle))} Z`
}

type Extent = {
  nodes: Array<{ x: number; y: number; w: number; h: number }>
  edges: Array<{ lane?: boolean }>
}

export function bounds(graph: Extent) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  graph.nodes.forEach((n) => {
    minX = Math.min(minX, n.x - 10)
    minY = Math.min(minY, n.y - 36)
    maxX = Math.max(maxX, n.x + n.w + 30)
    maxY = Math.max(maxY, n.y + n.h + 24)
  })
  const lanes = graph.edges.filter((e) => e.lane).length
  return { minX, minY, maxX: maxX + 24 + lanes * 12, maxY }
}

export type View = { k: number; x: number; y: number }

export function fitView(graph: Extent, width: number, height: number, reserved = 0): View {
  const b = bounds(graph)
  const pad = 30
  const k = Math.max(
    0.2,
    Math.min(
      1.25,
      (width - pad * 2) / (b.maxX - b.minX),
      (height - reserved - pad * 2) / (b.maxY - b.minY),
    ),
  )
  return {
    k,
    x: (width - (b.maxX - b.minX) * k) / 2 - b.minX * k,
    y: Math.max(pad, (height - reserved - (b.maxY - b.minY) * k) / 2) - b.minY * k,
  }
}

export function zoomAt(view: View, px: number, py: number, k: number): View {
  const next = Math.min(2, Math.max(0.2, k))
  return {
    k: next,
    x: px - ((px - view.x) / view.k) * next,
    y: py - ((py - view.y) / view.k) * next,
  }
}
