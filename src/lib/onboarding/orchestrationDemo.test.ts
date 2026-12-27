import { describe, expect, it } from 'vitest'

import { DEMO_AT, DEMO_CYCLE, DEMO_WORKERS, demoDoneCount, demoWorkerAt } from './orchestrationDemo'

describe('orchestration demo', () => {
  it('takes every worker from the queue to the end', () => {
    for (const [index, worker] of DEMO_WORKERS.entries()) {
      expect(demoWorkerAt(index, 0).phase).toBe('queued')
      expect(demoWorkerAt(index, worker.doneAt - 1)).toMatchObject({
        phase: 'running',
        act: worker.acts.at(-1),
      })
      expect(demoWorkerAt(index, worker.doneAt)).toMatchObject({
        phase: 'done',
        seconds: worker.seconds,
      })
    }
  })

  it('answers only after every worker is done, and before the cycle ends', () => {
    expect(demoDoneCount(DEMO_AT.answer)).toBe(DEMO_WORKERS.length)
    expect(demoDoneCount(DEMO_AT.diagram)).toBe(0)
    expect(DEMO_AT.fade).toBeLessThan(DEMO_CYCLE)
  })
})
