import type { Alt, Context, CostSubject, Resolution } from './state'

export type Side = 'top' | 'bottom' | 'left' | 'right'
export type Box = { id: string; x: number; y: number; w: number; h: number; cx: number; cy: number }

export type NodeRef =
  | { kind: 'phase'; id: string }
  | { kind: 'role'; name: string }
  | { kind: 'route'; ids: string[] }
  | { kind: 'gate'; id: string }
  | { kind: 'routing-rules' }

export type RoleNode = Box & {
  type: 'role'
  title: string
  lead: boolean
  readOnly: boolean
  workers: number
  isolate: boolean
  runner: string | null
  tier: string | null
  resolved: Resolution
  alts: Alt[]
  ref: NodeRef
  chain?: boolean
}

export type DecisionLabel = 'yes' | 'no'

export type DecisionNode = Box & {
  type: 'decision'
  text: string
  labels: [DecisionLabel, DecisionLabel]
  ref: NodeRef
  evaluate?: (c: Context) => Set<number>
  gate?: boolean
  chain?: boolean
}

export type StartNode = Box & { type: 'start' }
export type EntryNode = Box & { type: 'entry' }
export type EndNode = Box & { type: 'end'; next: string | null }
export type GhostNode = Box & { type: 'ghost'; parent: string; side: 'left' | 'right'; alt: Alt }

export type FlowNode = RoleNode | DecisionNode | StartNode | EntryNode | EndNode | GhostNode

export type FlowEdge = {
  from: string
  out?: number
  fromSide: Side
  to: string
  toSide: Side
  label?: DecisionLabel | 'recheck'
  kind?: 'fail' | 'recheck'
  cond?: string[] | null
  subject?: CostSubject
  lane?: boolean
  climb?: boolean
}

export type Simulation = {
  reached: Set<string>
  edgeOn: Set<number>
  openOf: Record<string, Set<number> | null>
  bothLow: boolean
  blocked: boolean
  c: Context
  neutral?: boolean
}

export type FlowGraph = {
  nodes: FlowNode[]
  edges: FlowEdge[]
  byId: Record<string, FlowNode>
  sim: Simulation
}

export type Exit = {
  id: string
  out?: number
  side: Side
  label?: DecisionLabel
  lane?: boolean
  kind?: 'fail'
  drop?: boolean
}
