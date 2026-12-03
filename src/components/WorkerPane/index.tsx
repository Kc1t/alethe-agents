import {
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleX,
  Eye,
  FileDiff,
  GitBranch,
  LoaderCircle,
  Square,
  X,
} from 'lucide-react'
import { memo, useEffect, useMemo, useState } from 'react'

import { fmtUsd } from '../../lib/costFormat'
import { type TFunction, useT } from '../../lib/i18n'
import { workerSettingDisplay } from '../../lib/orchestratorWorkerDisplay'
import type { PaneProps } from '../../lib/plugins'
import {
  orchestratorAnswer,
  orchestratorCancelJob,
  type OrchestratorDecision,
  type OrchestratorJob,
  orchestratorJobDiff,
} from '../../lib/tauri'
import { isLightTheme, useAppliedTheme } from '../../lib/themes'
import {
  lastLines,
  planProgress,
  type PlanStep,
  type PlanStepState,
} from '../../lib/workersOnScreen'
import {
  retainOrchestratorFeed,
  useOrchestratorFeedStore,
} from '../../stores/orchestratorFeedStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { MarkdownRenderer } from '../MarkdownPane/MarkdownRenderer'
import { ApprovalAsk } from '../OrchestratorPane'
import {
  AgentGlyph,
  contextShare,
  diffLineClass,
  formatElapsed,
  formatTokens,
  playbookChip,
  statusTitle,
} from '../OrchestratorPane/nodeFormat'
import { useWorkerActivity } from './useWorkerActivity'
import { ActivityFeed } from './WorkerActivity'
import styles from './WorkerPane.module.css'

const FALLBACK_LINES = 12

const ACTIVE_STATUSES: ReadonlySet<OrchestratorJob['status']> = new Set([
  'queued',
  'running',
  'blocked',
])

const CLOCK_STATUSES: ReadonlySet<OrchestratorJob['status']> = new Set(['running', 'blocked'])

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function LiveElapsed({
  seconds,
  receivedAt,
  live,
}: {
  seconds: number | null
  receivedAt: number
  live: boolean
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!live) return
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [live])
  if (seconds === null) return null
  const value = live ? seconds + Math.max(0, (now - receivedAt) / 1_000) : seconds
  return <span className={styles.elapsed}>{formatElapsed(value)}</span>
}

function stepIcon(state: PlanStepState) {
  if (state === 'done') return <Check size={11} />
  if (state === 'running') return <LoaderCircle size={11} className={styles.spin} />
  if (state === 'failed') return <CircleX size={11} />
  return <Circle size={9} />
}

function PlanSection({ steps, known, t }: { steps: PlanStep[]; known: boolean; t: TFunction }) {
  const [open, setOpen] = useState(true)
  const done = steps.filter((step) => step.state === 'done').length
  return (
    <section className={styles.plan} data-open={open ? 'true' : undefined}>
      <button
        type="button"
        className={styles.planHead}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <ChevronDown size={11} aria-hidden /> : <ChevronRight size={11} aria-hidden />}
        <span>{t('orchestrator.planLabel')}</span>
        <span className={styles.planCount}>
          {known
            ? t('workerPane.planDone', { done, total: steps.length })
            : t('workerPane.planSteps', { count: steps.length })}
        </span>
      </button>
      {open ? (
        <ol className={styles.planList}>
          {steps.map((step, index) => (
            <li key={`${index}-${step.text}`} className={styles.planStep} data-state={step.state}>
              <span className={styles.stepIcon} aria-hidden>
                {stepIcon(step.state)}
              </span>
              <span className={styles.stepText}>{step.text}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  )
}

type WorkerViewProps = {
  job: OrchestratorJob
  receivedAt: number
  onClose: () => void
}

function WorkerView({ job, receivedAt, onClose }: WorkerViewProps) {
  const t = useT()
  const uiTheme = useProjectsStore((state) => state.preferences.uiTheme)
  const appliedTheme = useAppliedTheme(uiTheme)
  const dark = !isLightTheme(appliedTheme)
  const pushToast = useUiStore((state) => state.pushToast)
  const activity = useWorkerActivity(job.id)
  const [view, setView] = useState<'activity' | 'diff'>('activity')
  const [diff, setDiff] = useState<string | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [answering, setAnswering] = useState(false)
  const [briefOpen, setBriefOpen] = useState(false)

  const finished = !ACTIVE_STATUSES.has(job.status)
  const plan = useMemo(
    () => planProgress(job.plan, activity.items, job.status === 'done'),
    [job.plan, activity.items, job.status],
  )
  const feedItems = useMemo(
    () =>
      plan.matched.size === 0
        ? activity.items
        : activity.items.filter((item) => !plan.matched.has(item.id)),
    [activity.items, plan.matched],
  )
  const settings = workerSettingDisplay(job)
  const share = contextShare(job)
  const tokens = formatTokens(job.tokens?.total?.totalTokens)
  const cost =
    job.costUsd !== null ? fmtUsd(job.costUsd) : tokens ? t('orchestrator.noPrice') : null
  const report = job.summary.trim()
  const playbook = job.playbook ? playbookChip(job.playbook, t) : null
  const stoppable = !job.native && ACTIVE_STATUSES.has(job.status)
  const showFeed = !finished || feedItems.length > 0
  const brief = job.spec.trim()

  const stop = async () => {
    try {
      await orchestratorCancelJob(job.id)
    } catch (error) {
      pushToast({ title: t('orchestrator.stopFailed'), body: errorText(error) })
    }
  }

  const answer = async (jobId: string, decision: OrchestratorDecision) => {
    if (answering) return
    setAnswering(true)
    try {
      await orchestratorAnswer(jobId, decision)
    } catch (error) {
      pushToast({ title: t('orchestrator.answerFailed'), body: errorText(error) })
    } finally {
      setAnswering(false)
    }
  }

  const toggleDiff = () => {
    if (view === 'diff') {
      setView('activity')
      return
    }
    setView('diff')
    if (diff !== null || diffLoading) return
    setDiffLoading(true)
    orchestratorJobDiff(job.id)
      .then(setDiff, (error: unknown) => {
        setView('activity')
        pushToast({ title: t('orchestrator.diffFailed'), body: errorText(error) })
      })
      .finally(() => setDiffLoading(false))
  }

  const briefBlock = brief ? (
    <button
      type="button"
      className={styles.brief}
      data-open={briefOpen ? 'true' : undefined}
      aria-expanded={briefOpen}
      onClick={() => setBriefOpen((value) => !value)}
    >
      <span className={styles.label}>{t('workerPane.task')}</span>
      <span className={styles.briefText}>{brief}</span>
    </button>
  ) : null

  const fallback = finished ? [] : lastLines(job.summary, FALLBACK_LINES)
  const empty =
    fallback.length > 0 ? (
      <div className={styles.fallback}>
        <span className={styles.label}>{t('workerPane.latest')}</span>
        {fallback.map((line, index) => (
          <p key={index} className={styles.fallbackLine}>
            {line}
          </p>
        ))}
      </div>
    ) : finished ? null : (
      <p className={styles.placeholder}>
        {job.status === 'queued' ? t('workerPane.waitingSlot') : t('workerPane.noActivity')}
      </p>
    )

  return (
    <section
      className={styles.pane}
      data-status={job.status}
      data-finished={finished ? 'true' : undefined}
    >
      <header className={styles.head}>
        <AgentGlyph
          agent={job.agent}
          theme={uiTheme}
          size={14}
          title={t('orchestrator.agentTitle', { agent: job.agent })}
          className={styles.glyph}
        />
        <span className={styles.identity}>
          <span className={styles.agent}>{job.agent}</span>
          <span className={styles.sep} aria-hidden>
            ·
          </span>
          <span className={settings.model.value ? styles.setting : styles.settingDefault}>
            {settings.model.value ?? t('orchestrator.cliDefault')}
          </span>
          {settings.effort.value ? (
            <>
              <span className={styles.sep} aria-hidden>
                ·
              </span>
              <span className={styles.setting}>{settings.effort.value}</span>
            </>
          ) : null}
        </span>
        <span className={styles.state} title={statusTitle(job.status, t)}>
          <span className={styles.dot} aria-hidden />
          {t(`orchestrator.status.${job.status}`)}
        </span>
        <LiveElapsed
          seconds={job.seconds}
          receivedAt={receivedAt}
          live={CLOCK_STATUSES.has(job.status)}
        />
        <button
          type="button"
          className={styles.iconBtn}
          title={finished ? t('common.close') : t('workerPane.closeRunning')}
          aria-label={finished ? t('common.close') : t('workerPane.closeRunning')}
          onClick={onClose}
        >
          <X size={13} />
        </button>
      </header>

      <div className={styles.chips}>
        <span className={styles.jobId}>{job.id}</span>
        {job.role ? (
          <span className={styles.chip} title={t('orchestrator.roleTitle', { role: job.role })}>
            {job.role}
          </span>
        ) : null}
        {playbook ? (
          <span className={styles.chip} data-kind="playbook" title={playbook.title}>
            {playbook.label}
          </span>
        ) : null}
        {job.readOnly ? (
          <span className={styles.chip} title={t('orchestrator.readOnlyTitle')}>
            <Eye size={10} aria-hidden />
            {t('orchestrator.readOnly')}
          </span>
        ) : null}
        {job.worktree ? (
          <span className={styles.chip} title={job.worktree}>
            <GitBranch size={10} aria-hidden />
            {t('orchestrator.isolated')}
          </span>
        ) : null}
      </div>

      {share !== null ? (
        <span
          className={styles.contextTrack}
          title={t('orchestrator.contextTitle', { percent: share })}
          aria-hidden
        >
          <i style={{ width: `${share}%` }} />
        </span>
      ) : null}

      <div
        className={styles.body}
        data-compact={view === 'activity' && !showFeed ? 'true' : undefined}
      >
        {view === 'diff' ? (
          diffLoading ? (
            <p className={styles.placeholder}>{t('orchestrator.diffLoading')}</p>
          ) : (
            <pre className={styles.diff}>
              {(diff || t('diff.empty')).split('\n').map((line, index) => (
                <span key={index} className={diffLineClass(line, styles)}>
                  {line}
                  {'\n'}
                </span>
              ))}
            </pre>
          )
        ) : (
          <>
            {plan.steps.length > 0 ? (
              <PlanSection steps={plan.steps} known={plan.known} t={t} />
            ) : null}
            {showFeed ? (
              <ActivityFeed items={feedItems} dark={dark} t={t} lead={briefBlock} empty={empty} />
            ) : null}
          </>
        )}
      </div>

      <footer
        className={styles.foot}
        data-expand={view === 'activity' && !showFeed ? 'true' : undefined}
        data-asking={job.status === 'blocked' && job.pendingApproval ? 'true' : undefined}
      >
        {job.status === 'blocked' && job.pendingApproval ? (
          <div className={styles.askSlot}>
            <ApprovalAsk
              job={job}
              ask={job.pendingApproval}
              answering={answering}
              onAnswer={(jobId, decision) => void answer(jobId, decision)}
              t={t}
            />
          </div>
        ) : null}
        {finished && view === 'activity' ? (
          <div className={styles.report}>
            <div className={styles.reportInner}>
              {!showFeed ? briefBlock : null}
              <span className={styles.label}>{t('orchestrator.reportTab')}</span>
              {job.status === 'failed' && job.outcome ? (
                <p className={styles.outcome}>{job.outcome}</p>
              ) : null}
              {report ? (
                <div className={styles.reportBody}>
                  <MarkdownRenderer content={report} dark={dark} />
                </div>
              ) : (
                <p className={styles.placeholder}>{t('orchestrator.noReport')}</p>
              )}
            </div>
          </div>
        ) : null}
        <div className={styles.bar}>
          {stoppable ? (
            <button
              type="button"
              className={`${styles.btn} ${styles.btnDanger}`}
              title={t('orchestrator.stopWorker')}
              onClick={() => void stop()}
            >
              <Square size={10} aria-hidden />
              {t('orchestrator.menuStop')}
            </button>
          ) : null}
          {finished && job.hasDiff ? (
            <button
              type="button"
              className={styles.btn}
              aria-pressed={view === 'diff'}
              onClick={toggleDiff}
            >
              <FileDiff size={11} aria-hidden />
              {view === 'diff' ? t('workerPane.viewActivity') : t('workerPane.viewDiff')}
            </button>
          ) : null}
          <span className={styles.spacer} />
          {tokens || cost ? (
            <span className={styles.usage}>
              {tokens ? <span title={t('orchestrator.tokensTitle')}>{tokens}</span> : null}
              {tokens && cost ? <span aria-hidden> · </span> : null}
              {cost ? <span title={t('orchestrator.costTitle')}>{cost}</span> : null}
            </span>
          ) : null}
          {finished ? (
            <button type="button" className={`${styles.btn} ${styles.btnStrong}`} onClick={onClose}>
              {t('common.close')}
            </button>
          ) : null}
        </div>
      </footer>
    </section>
  )
}

function GoneView({
  jobId,
  loaded,
  onClose,
  t,
}: {
  jobId: string
  loaded: boolean
  onClose: () => void
  t: TFunction
}) {
  return (
    <section className={styles.pane} data-status="gone">
      <header className={styles.head}>
        <span className={styles.identity}>
          <span className={styles.jobIdHead}>{jobId}</span>
        </span>
        <button
          type="button"
          className={styles.iconBtn}
          title={t('common.close')}
          aria-label={t('common.close')}
          onClick={onClose}
        >
          <X size={13} />
        </button>
      </header>
      <div className={styles.gone}>
        <p>{loaded ? t('workerPane.notTracked') : t('workerPane.connecting')}</p>
        {loaded ? <small>{t('workerPane.notTrackedBody')}</small> : null}
        <button type="button" className={styles.btn} onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
    </section>
  )
}

export const WorkerPane = memo(function WorkerPane({ projectId, terminal }: PaneProps) {
  const t = useT()
  const jobId = terminal.workerJobId ?? ''
  const deleteTerminal = useProjectsStore((state) => state.deleteTerminal)
  const loaded = useOrchestratorFeedStore((state) => state.snapshot !== null)
  const job = useOrchestratorFeedStore(
    (state) => state.snapshot?.jobs.find((entry) => entry.id === jobId) ?? null,
  )
  const receivedAt = useOrchestratorFeedStore((state) => state.receivedAt)

  useEffect(() => retainOrchestratorFeed(), [])

  const close = () => deleteTerminal(projectId, terminal.id)

  if (!job) return <GoneView jobId={jobId} loaded={loaded} onClose={close} t={t} />
  return <WorkerView key={job.id} job={job} receivedAt={receivedAt} onClose={close} />
})
