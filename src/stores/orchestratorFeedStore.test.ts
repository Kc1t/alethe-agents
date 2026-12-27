import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { OrchestratorJob, OrchestratorJobsUpdate, OrchestratorSnapshot } from '../lib/tauri'

const bridge = vi.hoisted(() => ({
  jobs: vi.fn(),
  push: undefined as ((update: unknown) => void) | undefined,
}))

vi.mock('../lib/tauri', () => ({
  orchestratorJobs: bridge.jobs,
  listenOrchestratorJobs: vi.fn(async (handler: (update: unknown) => void) => {
    bridge.push = handler
    return () => {
      bridge.push = undefined
    }
  }),
}))

import { retainOrchestratorFeed, useOrchestratorFeedStore } from './orchestratorFeedStore'

const job = (id: string, status = 'running') => ({ id, status }) as OrchestratorJob
const board = (...jobs: OrchestratorJob[]) => ({ jobs }) as OrchestratorSnapshot
const update = (order: string[], ...jobs: OrchestratorJob[]): OrchestratorJobsUpdate => ({
  ...board(...jobs),
  order,
})
const shown = () =>
  useOrchestratorFeedStore.getState().snapshot?.jobs.map((item) => `${item.id}:${item.status}`)

describe('orchestrator feed', () => {
  beforeEach(() => {
    bridge.jobs.mockReset()
  })

  it('applies a change that arrives while the board is still loading', async () => {
    let answer: (snapshot: OrchestratorSnapshot) => void = () => {}
    bridge.jobs.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const release = retainOrchestratorFeed()
    await vi.waitFor(() => expect(bridge.jobs).toHaveBeenCalled())

    bridge.push?.(update(['a', 'b'], job('b', 'done')))
    answer(board(job('a'), job('b')))
    await vi.waitFor(() => expect(shown()).toEqual(['a:running', 'b:done']))
    release()
    expect(useOrchestratorFeedStore.getState().snapshot).toBeNull()
  })

  it('loads the board again when a push names a job it never received', async () => {
    bridge.jobs.mockResolvedValueOnce(board(job('a')))
    const release = retainOrchestratorFeed()
    await vi.waitFor(() => expect(shown()).toEqual(['a:running']))

    bridge.jobs.mockResolvedValueOnce(board(job('a'), job('b')))
    bridge.push?.(update(['a', 'b']))
    await vi.waitFor(() => expect(shown()).toEqual(['a:running', 'b:running']))
    release()
  })
})
