import { describe, expect, it } from 'vitest'

import type { OrchestratorActivityItem } from '../tauri/orchestrator'
import {
  lastLines,
  paneCellId,
  planProgress,
  workerColumns,
  workersOnScreenLayout,
} from './workersOnScreen'

const planItem = (id: string, text: string, state: OrchestratorActivityItem['state']) =>
  ({ id, seq: 1, at: 1, kind: 'plan', text, state }) as OrchestratorActivityItem

describe('workersOnScreenLayout', () => {
  it('gives the planner the full-height first column and stacks a lone column of workers', () => {
    const layout = workersOnScreenLayout(['planner'], ['w1', 'w2'], 1)

    expect(layout.cols).toBe(2)
    expect(layout.rows).toBe(2)
    expect(layout.cells.planner).toEqual({ col: 1, row: 1, colSpan: 1, rowSpan: 2 })
    expect(layout.cells.w1).toEqual({ col: 2, row: 1, colSpan: 1, rowSpan: 1 })
    expect(layout.cells.w2).toEqual({ col: 2, row: 2, colSpan: 1, rowSpan: 1 })
  })

  it('stretches the last worker over the columns its row leaves empty', () => {
    const layout = workersOnScreenLayout(['planner'], ['w1', 'w2', 'w3'], 2)

    expect(layout.cols).toBe(3)
    expect(layout.cells.w3).toEqual({ col: 2, row: 2, colSpan: 2, rowSpan: 1 })
    expect(layout.colSizes).toHaveLength(3)
  })

  it('never leaves a slot uncovered, for any worker count up to the cap', () => {
    for (let count = 1; count <= 8; count++) {
      for (let columns = 1; columns <= 3; columns++) {
        const workers = Array.from({ length: count }, (_, index) => `w${index}`)
        const layout = workersOnScreenLayout(['planner'], workers, columns)
        const covered = new Set<string>()
        for (const cell of Object.values(layout.cells)) {
          for (let row = cell.row; row < cell.row + cell.rowSpan; row++) {
            for (let col = cell.col; col < cell.col + cell.colSpan; col++) {
              const slot = `${row}:${col}`
              expect(covered.has(slot)).toBe(false)
              covered.add(slot)
            }
          }
        }
        expect(covered.size).toBe(layout.cols * layout.rows)
        expect(layout.cols).toBeLessThanOrEqual(4)
      }
    }
  })

  it('splits the first column between two planners', () => {
    const layout = workersOnScreenLayout(['a', 'b'], ['w1', 'w2', 'w3'], 1)

    expect(layout.rows).toBe(6)
    expect(layout.cells.a).toEqual({ col: 1, row: 1, colSpan: 1, rowSpan: 3 })
    expect(layout.cells.b).toEqual({ col: 1, row: 4, colSpan: 1, rowSpan: 3 })
    expect(layout.cells.w2).toEqual({ col: 2, row: 3, colSpan: 1, rowSpan: 2 })
  })

  it('fills the whole area with workers when no planner is on screen', () => {
    const layout = workersOnScreenLayout([], ['w1', 'w2'], 2)

    expect(layout.cols).toBe(2)
    expect(layout.colSizes).toBeUndefined()
    expect(layout.cells.w1.col).toBe(1)
  })
})

describe('workerColumns', () => {
  it('stacks a few workers beside the planner and widens the grid as more arrive', () => {
    const size = { width: 1100, height: 900 }
    expect(workerColumns(1, true, size)).toBe(1)
    expect(workerColumns(2, true, size)).toBe(1)
    expect(workerColumns(4, true, size)).toBe(2)
    expect(workerColumns(8, true, { width: 1900, height: 1000 })).toBe(3)
  })

  it('falls back to a fixed rule before the frame has been measured', () => {
    expect(workerColumns(2, true, null)).toBe(1)
    expect(workerColumns(5, true, null)).toBe(2)
    expect(workerColumns(8, true, null)).toBe(3)
  })
})

describe('paneCellId', () => {
  it('resolves a grouped terminal to the member that draws its group', () => {
    const groups = [{ paneIds: ['planner', 'board'] }]
    expect(paneCellId(groups, 'planner')).toBe('planner')
    expect(paneCellId(groups, 'board')).toBe('planner')
    expect(paneCellId(groups, 'loose')).toBe('loose')
  })
})

describe('planProgress', () => {
  it('reads step states from plan items with the same text', () => {
    const result = planProgress(
      ['Read the code', 'Write the fix', 'Run the tests'],
      [planItem('p1', ' read the  code', 'done'), planItem('p2', 'Write the fix', 'running')],
      false,
    )

    expect(result.steps.map((step) => step.state)).toEqual(['done', 'running', 'pending'])
    expect([...result.matched]).toEqual(['p1', 'p2'])
    expect(result.known).toBe(true)
  })

  it('marks every step done once the job is done, and leaves unmatched plan items alone', () => {
    const result = planProgress(['One', 'Two'], [planItem('p9', 'Something else', 'done')], true)

    expect(result.steps.every((step) => step.state === 'done')).toBe(true)
    expect(result.matched.size).toBe(0)
  })

  it('says nothing is known while no step has reported a state', () => {
    expect(planProgress(['One'], [], false).known).toBe(false)
  })
})

describe('lastLines', () => {
  it('keeps the last non-empty lines', () => {
    expect(lastLines('a\n\nb\n  \nc\nd\n', 2)).toEqual(['c', 'd'])
  })
})
