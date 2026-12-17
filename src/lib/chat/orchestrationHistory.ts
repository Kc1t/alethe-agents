import type { OrchestratorJob } from '../tauri'

export type FailureReason = 'limit' | 'error' | 'stopped'

const LIMIT_PATTERN =
  /usage limit|rate.?limit|limit (?:reached|exceeded)|hit your .*limit|quota|out of (?:credits|tokens)|\b429\b/i

const FAILED_STATUSES = new Set(['failed', 'cancelled', 'interrupted'])
const ACTIVE_STATUSES = new Set(['queued', 'running', 'blocked'])

export function runNumber(runId: string): number {
  const value = Number.parseInt(runId.replace(/^run-/, ''), 10)
  return Number.isNaN(value) ? 0 : value
}

export function failureReason(job: OrchestratorJob): FailureReason | null {
  if (!FAILED_STATUSES.has(job.status)) return null
  if (job.quota?.status === 'rejected') return 'limit'
  if (LIMIT_PATTERN.test(`${job.outcome ?? ''}\n${job.summary}`)) return 'limit'
  return job.status === 'cancelled' || job.status === 'interrupted' ? 'stopped' : 'error'
}

export function takeoverOf(
  job: OrchestratorJob,
  jobs: readonly OrchestratorJob[],
): OrchestratorJob | null {
  return job.supersededBy ? (jobs.find((other) => other.id === job.supersededBy) ?? null) : null
}

export type EarlierAttempt = {
  job: OrchestratorJob
  reason: FailureReason
  takenBy: OrchestratorJob | null
}

// Failed workers from the planner's earlier runs, plus ones another worker replaced in this run
export function earlierAttempts(jobs: readonly OrchestratorJob[], runId: string): EarlierAttempt[] {
  const current = runNumber(runId)
  return jobs.flatMap((job) => {
    const run = runNumber(job.runId)
    if (run > current || (run === current && !job.supersededBy)) return []
    const reason = failureReason(job)
    return reason && reason !== 'stopped' ? [{ job, reason, takenBy: takeoverOf(job, jobs) }] : []
  })
}

// Failed workers of a settled run that nobody took over
export function retryCandidates(
  runJobs: readonly OrchestratorJob[],
  plannerJobs: readonly OrchestratorJob[],
): OrchestratorJob[] {
  if (runJobs.length === 0 || runJobs.some((job) => ACTIVE_STATUSES.has(job.status))) return []
  const current = runNumber(runJobs[0].runId)
  if (plannerJobs.some((job) => runNumber(job.runId) > current)) return []
  return runJobs.filter((job) => {
    const reason = failureReason(job)
    return (reason === 'limit' || reason === 'error') && !job.supersededBy
  })
}

export function retryPrompt(failed: readonly OrchestratorJob[], agent: string): string {
  const tasks = failed.map((job, index) => `${index + 1}. ${job.spec.trim()}`).join('\n\n')
  return `These ${failed.length} delegated tasks did not finish. Delegate them again to ${agent} workers, with the same briefs:\n\n${tasks}`
}
