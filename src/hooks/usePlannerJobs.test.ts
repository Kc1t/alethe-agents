import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { OrchestratorJob, OrchestratorSnapshot } from '../lib/tauri'
import { useOrchestratorFeedStore } from '../stores/orchestratorFeedStore'
import { plannerActivityOf, usePlannerJobs } from './usePlannerJobs'

vi.mock(import('../lib/tauri'), async (importOriginal) => ({
  ...(await importOriginal()),
  listenOrchestratorJobs: vi.fn(() => Promise.resolve(() => {})),
  orchestratorJobs: vi.fn(() => new Promise<OrchestratorSnapshot>(() => {})),
}))

const PLANNER = 'pty-1'

function job(id: string, overrides: Partial<OrchestratorJob> = {}): OrchestratorJob {
  return { id, plannerId: PLANNER, status: 'running', ...overrides } as OrchestratorJob
}

function push(jobs: OrchestratorJob[]): void {
  act(() => {
    useOrchestratorFeedStore.setState({
      snapshot: { jobs } as OrchestratorSnapshot,
      receivedAt: Date.now(),
    })
  })
}

beforeEach(() => {
  useOrchestratorFeedStore.setState({ snapshot: null, receivedAt: 0 })
})

describe('plannerActivityOf', () => {
  it('counts only live workers of the given planners', () => {
    const activity = plannerActivityOf(
      [
        job('a'),
        job('b', { status: 'queued' }),
        job('c', { status: 'done' }),
        job('d', { status: 'blocked' }),
        job('e', { status: 'released' }),
        job('f', { supersededBy: 'a' }),
        job('g', { plannerId: 'other' }),
        job('h', { plannerId: null }),
      ],
      new Set([PLANNER]),
    )
    expect(activity).toEqual({ total: 4, running: 2, settled: 1, blocked: 1 })
  })

  it('counts nothing without planners', () => {
    expect(plannerActivityOf([job('a')], new Set())).toEqual({
      total: 0,
      running: 0,
      settled: 0,
      blocked: 0,
    })
  })
})

describe('usePlannerJobs', () => {
  it('keeps the same answer while a push leaves the counts unchanged', () => {
    let renders = 0
    const { result } = renderHook(() => {
      renders += 1
      return usePlannerJobs([PLANNER])
    })
    push([job('a')])
    const first = result.current
    const rendersAfterFirst = renders
    push([job('a', { seconds: 4 })])
    push([job('a', { seconds: 5 }), job('x', { plannerId: 'other' })])
    expect(result.current).toBe(first)
    expect(renders).toBe(rendersAfterFirst)
  })

  it("updates when this planner's workers change", () => {
    const { result } = renderHook(() => usePlannerJobs([PLANNER]))
    push([job('a')])
    push([job('a', { status: 'done' })])
    expect(result.current).toEqual({ total: 1, running: 0, settled: 1, blocked: 0 })
  })
})
