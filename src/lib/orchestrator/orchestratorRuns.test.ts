import { describe, expect, it } from 'vitest'

import type { OrchestratorJob, OrchestratorPlanner } from '../tauri'
import type { Project } from '../types'
import {
  aggregateAgentSpend,
  attentionOf,
  boardPlannerIds,
  countLanes,
  emptyCounts,
  findPlannerTerminal,
  groupPlanners,
  groupRuns,
  RUN_LANE_ORDER,
  worstState,
} from './orchestratorRuns'

function job(
  partial: Partial<OrchestratorJob> & Pick<OrchestratorJob, 'id' | 'runId'>,
): OrchestratorJob {
  return {
    plannerId: null,
    agent: 'codex',
    runLabel: null,
    rules: null,
    spec: 'spec',
    cwd: 'C:/repo',
    status: 'running',
    threadId: null,
    outcome: null,
    seconds: null,
    plan: [],
    tokens: null,
    costUsd: null,
    worktree: null,
    pendingApproval: null,
    hasDiff: false,
    summary: '',
    ...partial,
  }
}

describe('aggregateAgentSpend', () => {
  it('groups reported session spend by worker provider', () => {
    expect(
      aggregateAgentSpend([
        job({
          id: 'claude-1',
          runId: 'run-a',
          agent: 'claude',
          tokens: { total: { totalTokens: 1200 } },
          costUsd: 0.012,
        }),
        job({
          id: 'claude-2',
          runId: 'run-a',
          agent: 'claude',
          tokens: { total: { totalTokens: 800 } },
          costUsd: 0.008,
        }),
        job({
          id: 'codex-1',
          runId: 'run-a',
          agent: 'codex',
          tokens: { total: { totalTokens: 500 } },
          costUsd: null,
        }),
      ]),
    ).toEqual([
      {
        agent: 'claude',
        totalTokens: 2000,
        costUsd: 0.02,
        pricedWorkers: 2,
        unpricedWorkers: 0,
      },
      {
        agent: 'codex',
        totalTokens: 500,
        costUsd: 0,
        pricedWorkers: 0,
        unpricedWorkers: 1,
      },
    ])
  })

  it('ignores workers that have not reported usage yet', () => {
    expect(aggregateAgentSpend([job({ id: 'empty', runId: 'run-a' })])).toEqual([])
  })
})

describe('groupRuns', () => {
  it('groups jobs by run id, keeping first-seen order', () => {
    const runs = groupRuns([
      job({ id: 'job-01', runId: 'run-b' }),
      job({ id: 'job-02', runId: 'run-a' }),
      job({ id: 'job-03', runId: 'run-b' }),
    ])

    expect(runs.map((run) => run.id)).toEqual(['run-b', 'run-a'])
    expect(runs[0].jobs.map((entry) => entry.id)).toEqual(['job-01', 'job-03'])
  })

  it('falls back to the run id when no worker carries a label', () => {
    const [run] = groupRuns([job({ id: 'job-01', runId: 'run-a' })])
    expect(run.label).toBe('run-a')
  })

  it('takes the label from the first worker that has one', () => {
    const [run] = groupRuns([
      job({ id: 'job-01', runId: 'run-a', runLabel: '   ' }),
      job({ id: 'job-02', runId: 'run-a', runLabel: ' refactor pty ' }),
    ])
    expect(run.label).toBe('refactor pty')
  })

  it('carries no rule set when no worker in the run was briefed with one', () => {
    const [run] = groupRuns([job({ id: 'job-01', runId: 'run-a' })])
    expect(run.rules).toBeNull()
  })

  it('takes the rule set from the first worker that has one', () => {
    const [run] = groupRuns([
      job({ id: 'job-01', runId: 'run-a', rules: '   ' }),
      job({ id: 'job-02', runId: 'run-a', rules: ' frontend ' }),
    ])
    expect(run.rules).toBe('frontend')
  })

  it('reports the worst state among the workers of a run', () => {
    const [run] = groupRuns([
      job({ id: 'job-01', runId: 'run-a', status: 'done' }),
      job({ id: 'job-02', runId: 'run-a', status: 'running' }),
      job({ id: 'job-03', runId: 'run-a', status: 'failed' }),
    ])

    expect(run.state).toBe('failed')
    expect(run.counts).toEqual({ ...emptyCounts(), running: 1, failed: 1, finished: 1 })
  })

  it('ranks running above queued and queued above finished', () => {
    expect(worstState(countLanes([job({ id: 'a', runId: 'r', status: 'queued' })]))).toBe('queued')
    expect(
      worstState(
        countLanes([
          job({ id: 'a', runId: 'r', status: 'queued' }),
          job({ id: 'b', runId: 'r', status: 'running' }),
        ]),
      ),
    ).toBe('running')
    expect(
      worstState(
        countLanes([
          job({ id: 'a', runId: 'r', status: 'cancelled' }),
          job({ id: 'b', runId: 'r', status: 'released' }),
        ]),
      ),
    ).toBe('finished')
  })

  it('keeps interrupted work in its own lane, above the live workers', () => {
    const [run] = groupRuns([
      job({ id: 'job-01', runId: 'run-a', status: 'running' }),
      job({ id: 'job-02', runId: 'run-a', status: 'interrupted' }),
    ])

    expect(run.state).toBe('interrupted')
    expect(run.counts).toEqual({ ...emptyCounts(), running: 1, interrupted: 1 })
  })

  it('still reads as failed when a run has both a failure and interrupted work', () => {
    const [run] = groupRuns([
      job({ id: 'job-01', runId: 'run-a', status: 'interrupted' }),
      job({ id: 'job-02', runId: 'run-a', status: 'failed' }),
    ])

    expect(run.state).toBe('failed')
  })

  it('counts a blocked worker in its own lane', () => {
    const [run] = groupRuns([
      job({ id: 'job-01', runId: 'run-a', status: 'blocked' }),
      job({ id: 'job-02', runId: 'run-a', status: 'done' }),
    ])

    expect(run.state).toBe('blocked')
    expect(run.counts).toEqual({ ...emptyCounts(), blocked: 1, finished: 1 })
  })

  it('ranks blocked above every other lane', () => {
    for (const status of ['failed', 'interrupted', 'running', 'queued', 'done'] as const) {
      const [run] = groupRuns([
        job({ id: 'job-01', runId: 'run-a', status }),
        job({ id: 'job-02', runId: 'run-a', status: 'blocked' }),
      ])
      expect(run.state).toBe('blocked')
    }
  })

  it('leads the lane order with blocked', () => {
    expect(RUN_LANE_ORDER[0]).toBe('blocked')
    expect([...RUN_LANE_ORDER].sort()).toEqual(
      ['blocked', 'failed', 'finished', 'interrupted', 'queued', 'running'].sort(),
    )
  })

  it('has no state to report for an empty run', () => {
    expect(groupRuns([])).toEqual([])
  })
})

describe('attentionOf', () => {
  it('reports nothing when no work is waiting on the user', () => {
    expect(attentionOf(countLanes([job({ id: 'a', runId: 'r', status: 'running' })]))).toBeNull()
    expect(attentionOf(emptyCounts())).toBeNull()
  })

  it('puts blocked work ahead of failures and interruptions', () => {
    const counts = countLanes([
      job({ id: 'a', runId: 'r', status: 'failed' }),
      job({ id: 'b', runId: 'r', status: 'interrupted' }),
      job({ id: 'c', runId: 'r', status: 'blocked' }),
      job({ id: 'd', runId: 'r', status: 'blocked' }),
    ])

    expect(attentionOf(counts)).toEqual({ lane: 'blocked', count: 2 })
  })

  it('falls back to failures, then to interruptions', () => {
    expect(
      attentionOf(
        countLanes([
          job({ id: 'a', runId: 'r', status: 'failed' }),
          job({ id: 'b', runId: 'r', status: 'interrupted' }),
        ]),
      ),
    ).toEqual({ lane: 'failed', count: 1 })
    expect(attentionOf(countLanes([job({ id: 'a', runId: 'r', status: 'interrupted' })]))).toEqual({
      lane: 'interrupted',
      count: 1,
    })
  })
})

function planner(id: string, label: string, agent = 'claude'): OrchestratorPlanner {
  return { id, label, agent }
}

describe('groupPlanners', () => {
  it('makes one group per declared planner, ordered by label', () => {
    const groups = groupPlanners(
      [job({ id: 'job-01', runId: 'run-a', plannerId: 'pty-2' })],
      [planner('pty-2', 'refactor pty'), planner('pty-1', 'migrate CI')],
    )

    expect(groups.map((group) => group.id)).toEqual(['pty-1', 'pty-2'])
    expect(groups.map((group) => group.label)).toEqual(['migrate CI', 'refactor pty'])
    expect(groups.map((group) => group.agent)).toEqual(['claude', 'claude'])
  })

  it('keeps a declared planner that has delegated nothing', () => {
    const [group] = groupPlanners([], [planner('pty-1', 'migrate CI')])

    expect(group).toMatchObject({ id: 'pty-1', label: 'migrate CI', state: 'finished' })
    expect(group.runs).toEqual([])
    expect(group.jobs).toEqual([])
    expect(group.counts).toEqual(emptyCounts())
  })

  it('groups every run of a planner under its own tab', () => {
    const [group] = groupPlanners(
      [
        job({ id: 'job-01', runId: 'run-a', plannerId: 'pty-1' }),
        job({ id: 'job-02', runId: 'run-b', plannerId: 'pty-1' }),
        job({ id: 'job-03', runId: 'run-a', plannerId: 'pty-1' }),
      ],
      [planner('pty-1', 'refactor pty')],
    )

    expect(group.runs.map((run) => run.id)).toEqual(['run-a', 'run-b'])
    expect(group.runs[0].jobs.map((entry) => entry.id)).toEqual(['job-01', 'job-03'])
    expect(group.jobs).toHaveLength(3)
  })

  it('puts the jobs with no planner in a last unlabelled group', () => {
    const groups = groupPlanners(
      [
        job({ id: 'job-01', runId: 'run-a', plannerId: null }),
        job({ id: 'job-02', runId: 'run-b', plannerId: 'pty-1' }),
      ],
      [planner('pty-1', 'refactor pty')],
    )

    expect(groups.map((group) => group.id)).toEqual(['pty-1', null])
    expect(groups[1]).toMatchObject({ label: null, agent: null })
    expect(groups[1].jobs.map((entry) => entry.id)).toEqual(['job-01'])
  })

  it('never drops jobs whose planner is no longer declared', () => {
    const groups = groupPlanners(
      [
        job({ id: 'job-01', runId: 'run-a', plannerId: 'pty-gone' }),
        job({ id: 'job-02', runId: 'run-b', plannerId: null }),
      ],
      [],
    )

    expect(groups.map((group) => group.id)).toEqual(['pty-gone', null])
    expect(groups[0]).toMatchObject({ label: 'pty-gone', agent: null })
  })

  it('reports the worst state across every run of the planner', () => {
    const [group] = groupPlanners(
      [
        job({ id: 'job-01', runId: 'run-a', plannerId: 'pty-1', status: 'done' }),
        job({ id: 'job-02', runId: 'run-b', plannerId: 'pty-1', status: 'failed' }),
      ],
      [planner('pty-1', 'refactor pty')],
    )

    expect(group.state).toBe('failed')
    expect(group.counts).toEqual({ ...emptyCounts(), failed: 1, finished: 1 })
  })

  it('leaves a superseded worker off the board and keeps it for the spend', () => {
    const [group] = groupPlanners(
      [
        job({
          id: 'job-01',
          runId: 'run-a',
          plannerId: 'pty-1',
          status: 'failed',
          supersededBy: 'job-02',
        }),
        job({ id: 'job-02', runId: 'run-b', plannerId: 'pty-1', status: 'done' }),
      ],
      [planner('pty-1', 'refactor pty')],
    )

    expect(group.jobs.map((entry) => entry.id)).toEqual(['job-02'])
    expect(group.runs.map((run) => run.id)).toEqual(['run-b'])
    expect(group.state).toBe('finished')
    expect(group.counts).toEqual({ ...emptyCounts(), finished: 1 })
    expect(group.superseded.map((entry) => entry.id)).toEqual(['job-01'])
  })

  it('reads as blocked when any of its runs is waiting on the user', () => {
    const [group] = groupPlanners(
      [
        job({ id: 'job-01', runId: 'run-a', plannerId: 'pty-1', status: 'failed' }),
        job({ id: 'job-02', runId: 'run-b', plannerId: 'pty-1', status: 'blocked' }),
      ],
      [planner('pty-1', 'refactor pty')],
    )

    expect(group.state).toBe('blocked')
    expect(group.runs.map((run) => run.state)).toEqual(['failed', 'blocked'])
    expect(attentionOf(group.counts)).toEqual({ lane: 'blocked', count: 1 })
  })

  it('falls back to the planner id when the terminal has no usable name', () => {
    const [group] = groupPlanners([], [planner('pty-1', '   ', '  ')])
    expect(group).toMatchObject({ label: 'pty-1', agent: null })
  })

  it('has nothing to show without planners or jobs', () => {
    expect(groupPlanners([], [])).toEqual([])
  })
})

// A board opened next to a terminal shows that terminal's planner first (#248).
describe('boardPlannerIds', () => {
  const tab = (id: string, ptyId: string) => ({ id, type: 'claude' as const, ptyId, cwd: '' })
  const project = {
    id: 'proj-1',
    terminals: [
      { id: 'alpha', name: 'Alpha', tabs: [tab('a1', 'pty-alpha')], activeTabId: 'a1' },
      {
        id: 'zulu',
        name: 'Zulu',
        tabs: [tab('z1', 'pty-zulu-1'), tab('z2', 'pty-zulu-2')],
        activeTabId: 'z2',
      },
      { id: 'board', name: 'Orchestration', tabs: [], activeTabId: '', kind: 'orchestrator' },
    ],
    paneGroups: [{ id: 'g1', kind: 'orchestration', paneIds: ['zulu', 'board'] }],
  } as unknown as Project

  it("lists the grouped terminal's ptys, its active tab first", () => {
    expect(boardPlannerIds(project, 'board')).toEqual(['pty-zulu-2', 'pty-zulu-1'])
  })

  it('follows the terminal the board was started on, even when it is not the first pane', () => {
    const grouped = {
      ...project,
      paneGroups: [
        { id: 'g1', kind: 'orchestration', paneIds: ['alpha', 'zulu', 'board'], plannerId: 'zulu' },
      ],
    } as Project
    expect(boardPlannerIds(grouped, 'board')).toEqual(['pty-zulu-2', 'pty-zulu-1'])
  })

  it('has no preference for a board that is not grouped with a terminal', () => {
    expect(boardPlannerIds({ ...project, paneGroups: [] } as Project, 'board')).toEqual([])
    expect(boardPlannerIds(undefined, 'board')).toEqual([])
  })

  it("follows a chat planner by its conversation's planner id", () => {
    const withChat = {
      ...project,
      terminals: [
        ...project.terminals,
        {
          id: 'chat-1',
          name: 'Chat',
          tabs: [],
          activeTabId: '',
          kind: 'chat',
          chatConversationId: 'c1',
        },
      ],
      paneGroups: [
        { id: 'g2', kind: 'orchestration', paneIds: ['chat-1', 'board'], plannerId: 'chat-1' },
      ],
    } as unknown as Project
    expect(boardPlannerIds(withChat, 'board')).toEqual(['chat-c1'])
    expect(findPlannerTerminal([withChat], 'chat-c1')).toEqual({
      projectId: 'proj-1',
      terminalId: 'chat-1',
    })
  })
})
