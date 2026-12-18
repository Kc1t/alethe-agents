import type { OrchestratorActivityItem, OrchestratorActivityState } from '../tauri/orchestrator'
import type { GridCell, GridLayout } from '../types'

export const MAX_WORKER_PANES = 8
export const WORKER_CLOSE_DELAY_MS = 1_500

const MAX_WORKER_COLUMNS = 3
const TARGET_CELL_RATIO = 1.25

export type FrameSize = { width: number; height: number }

export function paneCellId(
  groups: readonly { paneIds: string[] }[] | undefined,
  terminalId: string,
): string {
  return groups?.find((group) => group.paneIds.includes(terminalId))?.paneIds[0] ?? terminalId
}

function anchorWeight(columns: number): number {
  return columns === 1 ? 1 : columns * 0.7
}

export function workerColumns(count: number, anchored: boolean, size: FrameSize | null): number {
  const max = Math.max(1, Math.min(MAX_WORKER_COLUMNS, count))
  if (!size || size.width <= 0 || size.height <= 0) {
    return Math.min(max, count <= 3 ? 1 : count <= 6 ? 2 : 3)
  }
  let best = 1
  let bestScore = Number.POSITIVE_INFINITY
  for (let columns = 1; columns <= max; columns++) {
    const zone = anchored ? size.width * (columns / (columns + anchorWeight(columns))) : size.width
    const ratio = zone / columns / (size.height / Math.ceil(count / columns))
    const score = Math.abs(Math.log(ratio / TARGET_CELL_RATIO))
    if (score < bestScore - 1e-6) {
      best = columns
      bestScore = score
    }
  }
  return best
}

export function workersOnScreenLayout(
  anchorIds: string[],
  cellIds: string[],
  columns: number,
): GridLayout {
  const anchors = anchorIds.length
  const width = Math.max(1, Math.min(columns, cellIds.length))
  const cellRows = Math.max(1, Math.ceil(cellIds.length / width))
  const span = Math.max(1, anchors)
  const offset = anchors > 0 ? 1 : 0
  const cells: Record<string, GridCell> = {}
  anchorIds.forEach((id, index) => {
    cells[id] = { col: 1, row: index * cellRows + 1, colSpan: 1, rowSpan: cellRows }
  })
  cellIds.forEach((id, index) => {
    const col = index % width
    const last = index === cellIds.length - 1
    cells[id] = {
      col: offset + col + 1,
      row: Math.floor(index / width) * span + 1,
      colSpan: last ? width - col : 1,
      rowSpan: span,
    }
  })
  return {
    cols: offset + width,
    rows: cellRows * span,
    cells,
    ...(anchors > 0
      ? { colSizes: [anchorWeight(width), ...Array.from({ length: width }, () => 1)] }
      : {}),
  }
}

export type PlanStepState = 'pending' | OrchestratorActivityState

export type PlanStep = { text: string; state: PlanStepState }

function stepKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function planProgress(
  plan: readonly string[],
  items: readonly OrchestratorActivityItem[],
  finished: boolean,
): { steps: PlanStep[]; matched: Set<string>; known: boolean } {
  const texts = plan.map((step) => step.trim()).filter(Boolean)
  const keys = new Set(texts.map(stepKey))
  const reported = new Map<string, OrchestratorActivityState>()
  const matched = new Set<string>()
  for (const item of items) {
    if (item.kind !== 'plan' || !keys.has(stepKey(item.text))) continue
    matched.add(item.id)
    if (item.state) reported.set(stepKey(item.text), item.state)
  }
  const steps = texts.map((text): PlanStep => ({
    text,
    state: reported.get(stepKey(text)) ?? (finished ? 'done' : 'pending'),
  }))
  return { steps, matched, known: finished || reported.size > 0 }
}

export function lastLines(text: string, count: number): string[] {
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
    .slice(-count)
}
