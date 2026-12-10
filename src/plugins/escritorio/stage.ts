import type { MessageKey } from '../../lib/i18n'

/**
 * The office grows with the workspace, like a simulation game. Its level comes only from how many
 * desks are taken (live sessions plus desks that failed a moment ago); nothing else is scored.
 */
export type Stage = { level: 1 | 2 | 3 | 4; maxDesks: number; name: MessageKey }

export const STAGES: readonly Stage[] = [
  { level: 1, maxDesks: 1, name: 'escritorio.stage.room' },
  { level: 2, maxDesks: 3, name: 'escritorio.stage.homeOffice' },
  { level: 3, maxDesks: 6, name: 'escritorio.stage.studio' },
  { level: 4, maxDesks: Infinity, name: 'escritorio.stage.floor' },
]

export function stageFor(desks: number): Stage {
  return STAGES.find((stage) => desks <= stage.maxDesks) ?? STAGES[STAGES.length - 1]
}

/** Desks needed to reach the next level, or null at the top. */
export function nextStage(desks: number): { stage: Stage; desks: number } | null {
  const current = stageFor(desks)
  const next = STAGES.find((stage) => stage.level === current.level + 1)
  return next ? { stage: next, desks: current.maxDesks + 1 } : null
}

export type DeskSlot = { x: number; z: number }

export type Zone = {
  projectId: string
  projectName: string
  x0: number
  x1: number
  z0: number
  z1: number
}

export type OfficeLayout = {
  stage: Stage
  width: number
  depth: number
  slots: Map<string, DeskSlot>
  /** Rooms per project, only on the office floor. */
  zones: Zone[]
}

export type LayoutSeat = { key: string; projectId: string; projectName: string }

// distances in metres; the worker faces -x, so a desk's back is towards the left wall
export const DESK_PITCH = 1.85
export const ROW_PITCH = 2.3
const WALL_GAP = 0.6
const ZONE_COLS = 2
const ZONE_PAD = 0.5
const ZONES_PER_BAND = 3
const LOUNGE = 3.2

const ROOM_SIZES: Record<1 | 2 | 3, { width: number; depth: number }> = {
  1: { width: 4.4, depth: 3.8 },
  2: { width: 6.2, depth: 6.4 },
  3: { width: 8.8, depth: 6.8 },
}

function row(count: number, x: number, center: number): DeskSlot[] {
  const start = center - ((count - 1) * DESK_PITCH) / 2
  return Array.from({ length: count }, (_, index) => ({ x, z: start + index * DESK_PITCH }))
}

function smallLayout(stage: Stage, seats: LayoutSeat[]): OfficeLayout {
  const size = ROOM_SIZES[stage.level as 1 | 2 | 3]
  const left = -size.width / 2 + WALL_GAP
  let slots: DeskSlot[]
  if (stage.level === 1) slots = [{ x: left, z: 0.35 }]
  else if (stage.level === 2) slots = row(seats.length, left, 0.15)
  else {
    const front = Math.ceil(seats.length / 2)
    slots = [...row(front, left, 0), ...row(seats.length - front, left + ROW_PITCH, 0)]
  }
  return {
    stage,
    ...size,
    slots: new Map(seats.map((seat, index) => [seat.key, slots[index]])),
    zones: [],
  }
}

function floorLayout(stage: Stage, seats: LayoutSeat[]): OfficeLayout {
  const groups: { projectId: string; projectName: string; keys: string[] }[] = []
  for (const seat of seats) {
    let group = groups.find((item) => item.projectId === seat.projectId)
    if (!group) {
      group = { projectId: seat.projectId, projectName: seat.projectName, keys: [] }
      groups.push(group)
    }
    group.keys.push(seat.key)
  }

  const zoneWidth = ZONE_COLS * DESK_PITCH + ZONE_PAD * 2
  const bands: (typeof groups)[] = []
  for (let i = 0; i < groups.length; i += ZONES_PER_BAND) {
    bands.push(groups.slice(i, i + ZONES_PER_BAND))
  }
  const bandDepths = bands.map(
    (band) => Math.max(...band.map((g) => Math.ceil(g.keys.length / ZONE_COLS))) * ROW_PITCH + 0.5,
  )
  const used = bandDepths.reduce((sum, depth) => sum + depth, 0)
  const width = Math.max(11, 0.2 + used + LOUNGE)
  const depth = Math.max(8, Math.max(...bands.map((band) => band.length)) * zoneWidth + 0.4)

  const slots = new Map<string, DeskSlot>()
  const zones: Zone[] = []
  let x0 = -width / 2 + 0.2
  bands.forEach((band, b) => {
    const bandWidth = band.length * zoneWidth
    let z0 = -bandWidth / 2
    for (const group of band) {
      group.keys.forEach((key, index) => {
        slots.set(key, {
          x: x0 + WALL_GAP - 0.2 + Math.floor(index / ZONE_COLS) * ROW_PITCH,
          z: z0 + ZONE_PAD + DESK_PITCH / 2 + (index % ZONE_COLS) * DESK_PITCH,
        })
      })
      zones.push({
        projectId: group.projectId,
        projectName: group.projectName,
        x0,
        x1: x0 + bandDepths[b],
        z0,
        z1: z0 + zoneWidth,
      })
      z0 += zoneWidth
    }
    x0 += bandDepths[b]
  })
  return { stage, width, depth, slots, zones }
}

export function layoutFor(seats: LayoutSeat[]): OfficeLayout {
  const stage = stageFor(seats.length)
  return stage.level === 4 ? floorLayout(stage, seats) : smallLayout(stage, seats)
}
