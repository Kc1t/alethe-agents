import type { OrchestratorJobsUpdate, OrchestratorSnapshot } from '../tauri/orchestrator'

export function asJobsUpdate(value: unknown): OrchestratorJobsUpdate {
  const snapshot = value as OrchestratorSnapshot
  return { ...snapshot, order: snapshot.jobs.map((job) => job.id) }
}
