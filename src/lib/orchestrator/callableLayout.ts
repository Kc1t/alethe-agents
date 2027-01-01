/** A box of the map, in pixels from its top left corner. */
export type MapBox = { x: number; y: number; width: number; height: number }

type Point = readonly [x: number, y: number]

/** The line from a box to one it leads to. */
export type MapEdge = { key: string; d: string; on: boolean }

/** Where lines touch a box. Lines that leave from the same point share it. */
export type MapPort = { at: Point; on: boolean }

/** `ends` are the points where the line touches the two boxes. */
type Path = { d: string; ends: readonly Point[] }

export type MapLine = {
  key: string
  /** The CLI or the provider the line hangs from. */
  parent: string
  height: number
  on: boolean
  /** A button, not something to call: no edge leads to it. */
  loose?: boolean
}

export type MapBlock = { key: string; on: boolean; lines: MapLine[] }

export type CallableLayout = {
  width: number
  height: number
  /** Null where the map is too narrow for it. */
  planner: MapBox | null
  boxes: ReadonlyMap<string, MapBox>
  edges: MapEdge[]
  ports: MapPort[]
}

const PLANNER = { width: 144, height: 56 }
const AGENT = { width: 204, height: 56 }
const LINE_WIDTH = { min: 220, max: 340 }
const GAP = { min: 36, max: 84 }
const PADDING = 16
/** The button that reads the lists again is in the corner, over the planner or the first CLI. */
const CORNER_HEIGHT = 32
const LINE_GAP = 8
const BLOCK_GAP = 28
/** How far the models of a provider step in. */
const INDENT = 24
const TURN = 8
/** A box that leads to many stays near the top instead of drifting to the middle, out of sight. */
const MAX_DROP = 150

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** Leaves the right side of a box and arrives at the left side of the other. */
function curve(from: MapBox, to: MapBox): Path {
  const start: Point = [from.x + from.width, from.y + from.height / 2]
  const end: Point = [to.x, to.y + to.height / 2]
  const middle = (start[0] + end[0]) / 2
  return {
    d: `M${start[0]} ${start[1]} C${middle} ${start[1]} ${middle} ${end[1]} ${end[0]} ${end[1]}`,
    ends: [start, end],
  }
}

/** Leaves the bottom of a provider and turns into one of its models, which are stepped in. */
function elbow(from: MapBox, to: MapBox): Path {
  const x = from.x + INDENT / 2
  const end: Point = [to.x, to.y + to.height / 2]
  const turn = `V${end[1] - TURN} Q${x} ${end[1]} ${x + TURN} ${end[1]}`
  return { d: `M${x} ${from.y + from.height} ${turn} H${end[0]}`, ends: [end] }
}

/** The columns that fit in `width`: with no room for all three, the planner is left out. */
function columns(width: number) {
  const inner = width - PADDING * 2
  const hasPlanner = inner >= PLANNER.width + GAP.min + AGENT.width + GAP.min + LINE_WIDTH.min
  const cards = AGENT.width + (hasPlanner ? PLANNER.width : 0)
  const gaps = hasPlanner ? 2 : 1
  const gap = clamp((inner - cards - LINE_WIDTH.max) / gaps, GAP.min, GAP.max)
  const lineWidth = clamp(inner - cards - gap * gaps, LINE_WIDTH.min, LINE_WIDTH.max)
  const total = cards + gap * gaps + lineWidth
  const left = Math.max(PADDING, Math.round((width - total) / 2))
  const agentX = left + (hasPlanner ? PLANNER.width + gap : 0)
  const lineX = agentX + AGENT.width + gap
  return { hasPlanner, left, agentX, lineX, lineWidth, width: Math.max(width, total + PADDING * 2) }
}

/** Places the planner, the CLIs and what each one can run, from left to right, within `width`. */
export function layoutCallable(blocks: readonly MapBlock[], width: number): CallableLayout {
  const { hasPlanner, left, agentX, lineX, lineWidth, width: mapWidth } = columns(width)
  const boxes = new Map<string, MapBox>()
  const edges: MapEdge[] = []
  const ports = new Map<string, MapPort>()
  const connect = (key: string, on: boolean, { d, ends }: Path) => {
    edges.push({ key, d, on })
    for (const at of ends) {
      ports.set(at.join(), { at, on: on || (ports.get(at.join())?.on ?? false) })
    }
  }
  const agents: { box: MapBox; key: string; on: boolean }[] = []
  let top = hasPlanner ? PADDING : PADDING + CORNER_HEIGHT
  for (const { key, on, lines } of blocks) {
    let y = top
    for (const line of lines) {
      const inset = line.parent === key ? 0 : INDENT
      const size = { width: lineWidth - inset, height: line.height }
      boxes.set(line.key, { x: lineX + inset, y, ...size })
      y += line.height + LINE_GAP
    }
    const height = Math.max(y - LINE_GAP - top, AGENT.height)
    const drop = Math.min(height / 2, MAX_DROP) - AGENT.height / 2
    const box = { ...AGENT, x: agentX, y: top + drop }
    boxes.set(key, box)
    agents.push({ box, key, on })
    for (const line of lines) {
      const [from, to] = [boxes.get(line.parent), boxes.get(line.key)]
      if (!from || !to || line.loose) continue
      connect(line.key, line.on, line.parent === key ? curve(from, to) : elbow(from, to))
    }
    top += height + BLOCK_GAP
  }

  let planner: MapBox | null = null
  if (hasPlanner && agents.length > 0) {
    const [first, last] = [agents[0].box, agents[agents.length - 1].box]
    planner = { ...PLANNER, x: left, y: Math.min((first.y + last.y) / 2, first.y + MAX_DROP) }
    for (const { box, key, on } of agents) connect(key, on, curve(planner, box))
  }
  return {
    width: mapWidth,
    height: top - BLOCK_GAP + PADDING,
    planner,
    boxes,
    edges,
    ports: [...ports.values()],
  }
}
