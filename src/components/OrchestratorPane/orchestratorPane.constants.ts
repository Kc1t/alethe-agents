import type { MessageKey } from '../../lib/i18n'
import type { AttentionLane, RunLane } from '../../lib/orchestrator/orchestratorRuns'
import type { OrchestratorJob } from '../../lib/tauri'

export const CLOCK_STATUSES: ReadonlySet<OrchestratorJob['status']> = new Set([
  'running',
  'blocked',
])

export const LANE_LABEL: Record<RunLane, `orchestrator.lane.${RunLane}`> = {
  blocked: 'orchestrator.lane.blocked',
  running: 'orchestrator.lane.running',
  queued: 'orchestrator.lane.queued',
  interrupted: 'orchestrator.lane.interrupted',
  failed: 'orchestrator.lane.failed',
  finished: 'orchestrator.lane.finished',
}

export const ATTENTION_LABEL: Record<AttentionLane, MessageKey> = {
  blocked: 'orchestrator.runBlocked',
  failed: 'orchestrator.runFailed',
  interrupted: 'orchestrator.runInterrupted',
}
