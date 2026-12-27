import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { asJobsUpdate } from '../../lib/orchestrator/orchestratorFeed.fixtures'
import type {
  OrchestratorActivityItem,
  OrchestratorJob,
  OrchestratorJobActivity,
  OrchestratorSnapshot,
} from '../../lib/tauri/orchestrator'

const bridge = vi.hoisted(() => ({
  snapshot: null as unknown,
  activity: vi.fn(),
  pushActivity: undefined as ((update: unknown) => void) | undefined,
  pushJobs: undefined as ((snapshot: unknown) => void) | undefined,
  cancel: vi.fn(async () => undefined),
  answer: vi.fn(async () => undefined),
  diff: vi.fn(async () => ''),
}))

vi.mock('../../lib/i18n', () => ({
  useT: () => (key: string, values?: Record<string, string | number>) =>
    values ? `${key} ${Object.values(values).join(' ')}` : key,
}))
vi.mock('../../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/tauri')>()),
  orchestratorJobs: vi.fn(async () => bridge.snapshot),
  listenOrchestratorJobs: vi.fn(async (handler: (snapshot: unknown) => void) => {
    bridge.pushJobs = (snapshot) => handler(asJobsUpdate(snapshot))
    return () => {}
  }),
  orchestratorJobActivity: (jobId: string) => bridge.activity(jobId),
  listenOrchestratorJobActivity: vi.fn(async (handler: (update: unknown) => void) => {
    bridge.pushActivity = handler
    return () => {}
  }),
  orchestratorCancelJob: bridge.cancel,
  orchestratorAnswer: bridge.answer,
  orchestratorJobDiff: bridge.diff,
}))
vi.mock('../MarkdownPane/MarkdownRenderer', () => ({
  MarkdownRenderer: ({ content }: { content: string }) => <div>{content}</div>,
}))
vi.mock('../OrchestratorPane', () => ({
  ApprovalAsk: ({ ask }: { ask: { command: string | null } }) => (
    <div data-testid="approval">{ask.command}</div>
  ),
}))

import { useProjectsStore } from '../../stores/projectsStore'
import { WorkerPane } from '.'

const job = (patch: Partial<OrchestratorJob> = {}): OrchestratorJob => ({
  id: 'job-03',
  plannerId: 'planner-pty',
  agent: 'codex',
  runId: 'run-1',
  runLabel: null,
  rules: null,
  spec: 'Add a dark mode toggle to the settings page',
  cwd: 'C:\\repo',
  status: 'running',
  threadId: null,
  outcome: null,
  seconds: 12,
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
})

const snapshotOf = (...jobs: OrchestratorJob[]): OrchestratorSnapshot => ({
  jobs,
  planners: [],
  running: jobs.filter((entry) => entry.status === 'running').length,
  queued: 0,
  concurrencyLimit: 4,
  shells: [],
  roles: [],
})

const item = (
  patch: Partial<OrchestratorActivityItem> & { id: string },
): OrchestratorActivityItem => ({
  seq: 1,
  at: 1,
  kind: 'message',
  text: '',
  ...patch,
})

const activityOf = (...items: OrchestratorActivityItem[]): OrchestratorJobActivity => ({
  jobId: 'job-03',
  items,
})

const terminal = {
  id: 'worker-pane',
  name: 'Worker job-03',
  cwd: 'C:\\repo',
  tabs: [],
  activeTabId: '',
  disabled: false,
  laneVisible: true,
  kind: 'worker' as const,
  workerJobId: 'job-03',
}

const deleteTerminal = vi.fn()

function show(current: OrchestratorJob, activity: OrchestratorJobActivity | Error = activityOf()) {
  bridge.snapshot = snapshotOf(current)
  bridge.activity.mockImplementation(async () => {
    if (activity instanceof Error) throw activity
    return activity
  })
  return render(<WorkerPane projectId="project-1" terminal={terminal} />)
}

beforeEach(() => {
  useProjectsStore.setState({ deleteTerminal })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  bridge.pushActivity = undefined
  bridge.pushJobs = undefined
})

describe('WorkerPane', () => {
  it('shows who the worker is and what it reports, in the order it happened', async () => {
    const { container } = show(
      job({
        model: 'gpt-5.5',
        effort: 'high',
        role: 'frontend',
        readOnly: true,
        worktree: 'C:\\repo\\.worktrees\\job-03',
        playbook: {
          id: 'feature',
          name: 'Feature',
          phase: 'implement',
          role: null,
          tier: null,
          profile: null,
        },
      }),
      activityOf(
        item({ id: 'm1', seq: 3, kind: 'message', text: 'The toggle is wired up.' }),
        item({ id: 'c1', seq: 1, kind: 'command', text: 'npm test', state: 'done', exitCode: 0 }),
        item({ id: 'f1', seq: 2, kind: 'file', text: 'src/settings/Theme.tsx' }),
      ),
    )

    expect(await screen.findByText('The toggle is wired up.')).toBeInTheDocument()
    expect(screen.getByText('codex')).toBeInTheDocument()
    expect(screen.getByText('gpt-5.5')).toBeInTheDocument()
    expect(screen.getByText('high')).toBeInTheDocument()
    expect(screen.getByText('frontend')).toBeInTheDocument()
    expect(screen.getByText('orchestrator.playbookChip implement Feature')).toBeInTheDocument()
    expect(screen.getByText('orchestrator.readOnly')).toBeInTheDocument()
    expect(screen.getByText('orchestrator.isolated')).toBeInTheDocument()
    expect(screen.getByText('orchestrator.status.running')).toBeInTheDocument()
    expect(screen.getByText('workerPane.exitCode 0')).toBeInTheDocument()

    const kinds = [...container.querySelectorAll('[data-kind]')]
      .map((element) => element.getAttribute('data-kind'))
      .filter((kind) => kind !== 'playbook')
    expect(kinds).toEqual(['command', 'file', 'message'])
  })

  it('replaces an item when an update with the same id arrives, and appends new ones', async () => {
    show(
      job(),
      activityOf(item({ id: 'c1', seq: 1, kind: 'command', text: 'npm test', state: 'running' })),
    )
    expect(await screen.findByText('npm test')).toBeInTheDocument()
    expect(screen.getByLabelText('workerPane.commandRunning')).toBeInTheDocument()

    await act(async () => {
      bridge.pushActivity?.({
        jobId: 'job-03',
        items: [
          item({
            id: 'c1',
            seq: 1,
            kind: 'command',
            text: 'npm test',
            state: 'failed',
            exitCode: 1,
          }),
          item({ id: 'e1', seq: 2, kind: 'error', text: '2 tests failed' }),
        ],
      })
      bridge.pushActivity?.({
        jobId: 'job-99',
        items: [item({ id: 'x1', seq: 1, kind: 'message', text: 'someone else' })],
      })
    })

    expect(screen.getAllByText('npm test')).toHaveLength(1)
    expect(screen.getByLabelText('workerPane.commandFailed')).toBeInTheDocument()
    expect(screen.getByText('workerPane.exitCode 1')).toBeInTheDocument()
    expect(screen.getByText('2 tests failed')).toBeInTheDocument()
    expect(screen.queryByText('someone else')).not.toBeInTheDocument()
  })

  it('keeps pushes that land before the buffer answers, and lets them win', async () => {
    let answer: (activity: OrchestratorJobActivity) => void = () => {}
    bridge.snapshot = snapshotOf(job())
    bridge.activity.mockImplementation(
      () => new Promise<OrchestratorJobActivity>((resolve) => (answer = resolve)),
    )
    render(<WorkerPane projectId="project-1" terminal={terminal} />)
    await waitFor(() => expect(bridge.pushActivity).toBeDefined())
    await waitFor(() => expect(bridge.activity).toHaveBeenCalledWith('job-03'))

    await act(async () => {
      bridge.pushActivity?.({
        jobId: 'job-03',
        items: [item({ id: 'c1', seq: 1, kind: 'command', text: 'cargo test', state: 'done' })],
      })
      answer(
        activityOf(
          item({ id: 'c1', seq: 1, kind: 'command', text: 'cargo test', state: 'running' }),
        ),
      )
    })

    expect(await screen.findByLabelText('workerPane.commandDone')).toBeInTheDocument()
  })

  it('falls back to the last lines of the summary when there is no activity to show', async () => {
    show(
      job({ summary: 'Reading the settings page\n\nFound the theme context\nAdding the toggle' }),
      new Error('Command orchestrator_job_activity not found'),
    )

    expect(await screen.findByText('Adding the toggle')).toBeInTheDocument()
    expect(screen.getByText('Found the theme context')).toBeInTheDocument()
    expect(screen.getByText('workerPane.latest')).toBeInTheDocument()
  })

  it('is never blank, even before the worker has said anything', async () => {
    show(job({ status: 'queued', seconds: null }))

    expect(await screen.findByText('workerPane.waitingSlot')).toBeInTheDocument()
    expect(screen.getByText('Add a dark mode toggle to the settings page')).toBeInTheDocument()
  })

  it('checks plan steps off as the worker reports them', async () => {
    show(
      job({ plan: ['Find the theme context', 'Add the toggle'] }),
      activityOf(
        item({ id: 'p1', seq: 1, kind: 'plan', text: 'Find the theme context', state: 'done' }),
      ),
    )

    expect(await screen.findByText('workerPane.planDone 1 2')).toBeInTheDocument()
    const step = screen.getByText('Find the theme context').closest('li')
    expect(step).toHaveAttribute('data-state', 'done')
    expect(screen.getByText('Add the toggle').closest('li')).toHaveAttribute(
      'data-state',
      'pending',
    )
  })

  it('stops a running worker and asks the person when it is blocked', async () => {
    const view = show(job())
    fireEvent.click(await screen.findByText('orchestrator.menuStop'))
    expect(bridge.cancel).toHaveBeenCalledWith('job-03')

    view.unmount()
    show(
      job({
        status: 'blocked',
        pendingApproval: {
          rpcId: 4,
          kind: 'command',
          command: 'rm -rf dist',
          cwd: null,
          reason: null,
          askedAtMs: 0,
        },
      }),
    )
    expect(await screen.findByTestId('approval')).toHaveTextContent('rm -rf dist')
  })

  it('shows the report, the diff and a way out once the worker is done', async () => {
    bridge.diff.mockResolvedValue('diff --git a/x b/x\n+added line\n-removed line')
    show(job({ status: 'done', seconds: 95, hasDiff: true, summary: 'Added the toggle.' }))

    const report = await screen.findByText('Added the toggle.')
    expect(report).toBeInTheDocument()
    expect(screen.queryByText('orchestrator.menuStop')).not.toBeInTheDocument()
    expect(screen.getByText('1m 35s')).toBeInTheDocument()

    fireEvent.click(screen.getByText('workerPane.viewDiff'))
    expect((await screen.findByText('+added line')).className).toMatch(/diffAdded/)
    expect(bridge.diff).toHaveBeenCalledWith('job-03')

    fireEvent.click(screen.getByText('workerPane.viewActivity'))
    expect(screen.getByText('Added the toggle.')).toBeInTheDocument()

    const footer = screen.getByText('Added the toggle.').closest('footer')!
    fireEvent.click(within(footer).getByText('common.close'))
    expect(deleteTerminal).toHaveBeenCalledWith('project-1', 'worker-pane')
  })

  it('follows a job update from the orchestrator feed', async () => {
    show(job())
    expect(await screen.findByText('orchestrator.status.running')).toBeInTheDocument()

    await act(async () => {
      bridge.pushJobs?.(snapshotOf(job({ status: 'failed', outcome: 'The tests did not pass' })))
    })

    expect(screen.getByText('orchestrator.status.failed')).toBeInTheDocument()
    expect(screen.getByText('The tests did not pass')).toBeInTheDocument()
  })

  it('resets activity and the selected view when a pane is rebound to another job', async () => {
    const view = show(
      job({ status: 'done', hasDiff: true }),
      activityOf(item({ id: 'old', text: 'Previous worker output' })),
    )
    expect(await screen.findByText('Previous worker output')).toBeInTheDocument()
    fireEvent.click(screen.getByText('workerPane.viewDiff'))
    await waitFor(() => expect(bridge.diff).toHaveBeenCalled())

    bridge.activity.mockResolvedValue({
      jobId: 'job-04',
      items: [item({ id: 'new', text: 'Next worker output' })],
    })
    await act(async () => {
      bridge.pushJobs?.(snapshotOf(job({ status: 'done', hasDiff: true }), job({ id: 'job-04' })))
    })
    view.rerender(
      <WorkerPane projectId="project-1" terminal={{ ...terminal, workerJobId: 'job-04' }} />,
    )

    expect(await screen.findByText('Next worker output')).toBeInTheDocument()
    expect(screen.queryByText('Previous worker output')).not.toBeInTheDocument()
    expect(screen.queryByText('workerPane.viewActivity')).not.toBeInTheDocument()
  })

  it('says so when the orchestrator no longer lists the job', async () => {
    bridge.snapshot = snapshotOf(job({ id: 'job-01' }))
    bridge.activity.mockResolvedValue(activityOf())
    render(<WorkerPane projectId="project-1" terminal={terminal} />)

    expect(await screen.findByText('workerPane.notTracked')).toBeInTheDocument()
    fireEvent.click(screen.getAllByText('common.close')[0])
    expect(deleteTerminal).toHaveBeenCalledWith('project-1', 'worker-pane')
  })
})
