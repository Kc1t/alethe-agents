import { describe, expect, it } from 'vitest'

import type { OrchestratorJob } from '../tauri'
import {
  earlierAttempts,
  failureReason,
  retryCandidates,
  retryPrompt,
  runNumber,
} from './orchestrationHistory'

function job(patch: Partial<OrchestratorJob>): OrchestratorJob {
  return {
    id: 'j',
    plannerId: 'chat-1',
    agent: 'codex',
    runId: 'run-01',
    runLabel: null,
    rules: null,
    spec: 'task',
    cwd: 'C:/w',
    status: 'done',
    threadId: null,
    outcome: null,
    seconds: null,
    plan: [],
    tokens: null,
    costUsd: null,
    quota: null,
    routing: null,
    worktree: null,
    role: null,
    model: null,
    effort: null,
    readOnly: false,
    pendingApproval: null,
    hasDiff: false,
    summary: '',
    ...patch,
  }
}

describe('orchestration history', () => {
  it('tells a usage limit from other failures', () => {
    expect(failureReason(job({ status: 'failed', outcome: "You've hit your usage limit" }))).toBe(
      'limit',
    )
    expect(failureReason(job({ status: 'failed', outcome: 'exit 1' }))).toBe('error')
    expect(failureReason(job({ status: 'cancelled' }))).toBe('stopped')
    expect(failureReason(job({ status: 'done' }))).toBeNull()
  })

  it('orders runs by number, not by text', () => {
    expect(runNumber('run-100')).toBeGreaterThan(runNumber('run-99'))
  })

  it('lists failed workers of earlier runs with who took over', () => {
    const failed = job({ id: 'a', status: 'failed', outcome: 'rate limit', supersededBy: 'b' })
    const takeover = job({ id: 'b', runId: 'run-02', agent: 'claude' })
    const attempts = earlierAttempts([failed, takeover], 'run-02')
    expect(attempts).toHaveLength(1)
    expect(attempts[0].reason).toBe('limit')
    expect(attempts[0].takenBy?.id).toBe('b')
  })

  it('offers a retry only for the latest settled run with untaken failures', () => {
    const failed = job({ id: 'a', status: 'failed', outcome: 'usage limit' })
    const running = job({ id: 'c', status: 'running' })
    expect(retryCandidates([failed], [failed])).toEqual([failed])
    expect(retryCandidates([failed, running], [failed, running])).toEqual([])
    const later = job({ id: 'd', runId: 'run-02' })
    expect(retryCandidates([failed], [failed, later])).toEqual([])
    expect(retryPrompt([failed], 'claude')).toContain('1. task')
  })
})
