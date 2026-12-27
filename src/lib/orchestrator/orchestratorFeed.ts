import type { OrchestratorJobsUpdate, OrchestratorSnapshot } from '../tauri'

export function applyJobsUpdate(
  current: OrchestratorSnapshot | null,
  update: OrchestratorJobsUpdate,
): OrchestratorSnapshot | null {
  const { order, jobs: changed, ...board } = update
  const known = new Map((current?.jobs ?? []).map((job) => [job.id, job]))
  for (const job of changed) known.set(job.id, job)
  const jobs = order.flatMap((id) => known.get(id) ?? [])
  return jobs.length === order.length ? { ...board, jobs } : null
}
