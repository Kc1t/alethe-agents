import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import type { OrchestratorJob, OrchestratorSnapshot } from '../lib/tauri'
import { useOrchestratorFeedStore } from '../stores/orchestratorFeedStore'
import { sameJobs, useFeedJobs } from './useFeedJobs'

function job(id: string, overrides: Partial<OrchestratorJob> = {}): OrchestratorJob {
  return { id, plannerId: 'chat-1', status: 'running', ...overrides } as OrchestratorJob
}

function push(jobs: OrchestratorJob[]): void {
  act(() => {
    useOrchestratorFeedStore.setState({
      snapshot: { jobs } as OrchestratorSnapshot,
      receivedAt: Date.now(),
    })
  })
}

const mine = (candidate: OrchestratorJob) => candidate.plannerId === 'chat-1'

beforeEach(() => {
  useOrchestratorFeedStore.setState({ snapshot: null, receivedAt: 0 })
})

describe('sameJobs', () => {
  it('compares jobs by content, not identity', () => {
    expect(sameJobs([job('a')], [job('a')])).toBe(true)
    expect(sameJobs([job('a')], [job('a', { status: 'done' })])).toBe(false)
    expect(sameJobs([job('a')], [job('a'), job('b')])).toBe(false)
  })
})

describe('useFeedJobs', () => {
  it('keeps its answer while only other planners change', () => {
    let renders = 0
    const { result } = renderHook(() => {
      renders += 1
      return useFeedJobs(mine)
    })
    push([job('a'), job('x', { plannerId: 'other' })])
    const first = result.current
    const rendersAfterFirst = renders
    push([job('a'), job('x', { plannerId: 'other', seconds: 3 })])
    push([job('a'), job('y', { plannerId: 'other' })])
    expect(result.current).toBe(first)
    expect(renders).toBe(rendersAfterFirst)
  })

  it('answers again when one of its own jobs changes', () => {
    const { result } = renderHook(() => useFeedJobs(mine))
    push([job('a')])
    push([job('a', { status: 'done' })])
    expect(result.current.map((entry) => entry.status)).toEqual(['done'])
  })

  it('keeps nothing without a filter', () => {
    const { result } = renderHook(() => useFeedJobs(null))
    push([job('a')])
    expect(result.current).toEqual([])
  })
})
