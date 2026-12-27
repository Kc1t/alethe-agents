import { describe, expect, it } from 'vitest'

import type { OrchestratorJob, OrchestratorSnapshot } from '../tauri'
import { applyJobsUpdate } from './orchestratorFeed'

const job = (id: string, status = 'running') => ({ id, status }) as OrchestratorJob
const board = (...jobs: OrchestratorJob[]) =>
  ({ jobs, running: jobs.length }) as OrchestratorSnapshot

describe('applyJobsUpdate', () => {
  it('replaces the changed job and keeps the others as the same object', () => {
    const current = board(job('a'), job('b'))
    const merged = applyJobsUpdate(current, { ...board(job('a', 'done')), order: ['a', 'b'] })
    expect(merged?.jobs.map((item) => item.status)).toEqual(['done', 'running'])
    expect(merged?.jobs[1]).toBe(current.jobs[1])
    expect(merged).not.toHaveProperty('order')
  })

  it('adds new jobs and drops the ones missing from the order', () => {
    const merged = applyJobsUpdate(board(job('a'), job('b')), {
      ...board(job('c')),
      order: ['c', 'b'],
    })
    expect(merged?.jobs.map((item) => item.id)).toEqual(['c', 'b'])
  })

  it('asks for the whole board when it does not know a job', () => {
    expect(applyJobsUpdate(null, { ...board(job('a')), order: ['a', 'b'] })).toBeNull()
  })
})
