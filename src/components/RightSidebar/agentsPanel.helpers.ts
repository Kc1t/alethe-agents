import type { OrchestratorJob, OrchestratorJobStatus } from '../../lib/tauri/orchestrator'

export const LIVE_STATUSES: ReadonlySet<OrchestratorJobStatus> = new Set([
  'queued',
  'running',
  'blocked',
])

export const TIMELESS_STATUSES: ReadonlySet<OrchestratorJobStatus> = new Set([
  'interrupted',
  'queued',
])

export function jobTitle(job: OrchestratorJob): string {
  const firstLine = job.spec
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean)
  return firstLine || job.runLabel || job.id
}
