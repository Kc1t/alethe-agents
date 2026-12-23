import { useCallback, useRef } from 'react'

import type { OrchestratorJob } from '../lib/tauri'
import { useOrchestratorFeedStore } from '../stores/orchestratorFeedStore'

const NO_JOBS: OrchestratorJob[] = []

/** Each board push parses into new objects, so jobs compare by what they hold. */
export function sameJobs(a: readonly OrchestratorJob[], b: readonly OrchestratorJob[]): boolean {
  if (a.length !== b.length) return false
  return a.every((job, index) => {
    const other = b[index]
    return job === other || JSON.stringify(job) === JSON.stringify(other)
  })
}

/**
 * The jobs on the orchestrator board that `filter` keeps. The board is pushed several times a
 * second while any worker runs; this answer keeps its identity until one of the kept jobs changes,
 * so a view of one run or one chat re-renders only for its own workers. Pass a stable `filter`
 * (or null for none).
 */
export function useFeedJobs(filter: ((job: OrchestratorJob) => boolean) | null): OrchestratorJob[] {
  const last = useRef<OrchestratorJob[]>(NO_JOBS)
  const select = useCallback(
    (state: { snapshot: { jobs: OrchestratorJob[] } | null }) => {
      const next = filter ? (state.snapshot?.jobs ?? NO_JOBS).filter(filter) : NO_JOBS
      if (sameJobs(last.current, next)) return last.current
      last.current = next
      return next
    },
    [filter],
  )
  return useOrchestratorFeedStore(select)
}
