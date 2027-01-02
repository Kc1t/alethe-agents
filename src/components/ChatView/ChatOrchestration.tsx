import { Check, ChevronDown, Network, PanelRight, Workflow } from 'lucide-react'
import { type ComponentProps, memo, useEffect, useMemo, useState } from 'react'

import { useFeedJobs } from '../../hooks/useFeedJobs'
import { openPlannerActivity } from '../../hooks/usePlannerJobs'
import {
  DIAGRAM_STYLES,
  type DiagramStyle,
  firstLine,
  latestDelegateId,
} from '../../lib/chat/chatOrchestration'
import { earlierAttempts, retryCandidates } from '../../lib/chat/orchestrationHistory'
import { useT } from '../../lib/i18n'
import type { OrchestratorJob } from '../../lib/tauri'
import type { ChatConversation, ChatToolBlock } from '../../lib/types'
import { chatPlannerId, useChatStore } from '../../stores/chatStore'
import { conversationById } from '../../stores/chatStore.records'
import { retainOrchestratorFeed } from '../../stores/orchestratorFeedStore'
import styles from './ChatOrchestration.module.css'
import { ORCHESTRATION_CARD_ATTR, useOrchestrationCard } from './chatOrchestrationCard'
import { EarlierAttempts, RetryOffer } from './ChatOrchestrationHistory'
import { WorkerRow } from './ChatOrchestrationWorker'
import { ChatSpinner } from './ChatSpinner'
import { ChatWorkerIcon } from './ChatWorkerIcon'
import { type DiagramPhase, type DiagramWorker, OrchestrationDiagram } from './OrchestrationDiagram'
import { workerModelText } from './workerModel'

type Phase = DiagramPhase
type Worker = DiagramWorker

const RUN_ID = /"runId"\s*:\s*"([^"]+)"/

function phaseOf(job: OrchestratorJob): Phase {
  if (job.pendingApproval || job.status === 'blocked') return 'blocked'
  switch (job.status) {
    case 'queued':
      return 'queued'
    case 'running':
      return 'running'
    case 'done':
    case 'released':
      return 'done'
    case 'cancelled':
    case 'interrupted':
      return 'stopped'
    default:
      return 'failed'
  }
}

function usePlannerFeed(conversationId: string, active: boolean): OrchestratorJob[] {
  useEffect(() => (active ? retainOrchestratorFeed() : undefined), [active])
  const filter = useMemo(() => {
    if (!active) return null
    const planner = chatPlannerId(conversationId)
    return (job: OrchestratorJob) => job.plannerId === planner
  }, [active, conversationId])
  return useFeedJobs(filter)
}

function AgentStack({ agents }: { agents: string[] }) {
  return (
    <span className={styles.stack}>
      {agents.map((agent) => (
        <span key={agent} className={styles.stackItem} title={agent}>
          <ChatWorkerIcon agent={agent} size={14} />
        </span>
      ))}
    </span>
  )
}

const STYLE_KEY = 'alethe.chat.diagramStyle'

function savedStyle(): DiagramStyle {
  try {
    const value = localStorage.getItem(STYLE_KEY)
    return DIAGRAM_STYLES.find((style) => style === value) ?? 'sketch'
  } catch {
    return 'sketch'
  }
}

function promptBefore(conv: ChatConversation, toolId: string): string {
  const index = conv.messages.findIndex(
    (message) =>
      message.role === 'assistant' &&
      message.blocks.some((block) => block.kind === 'tool' && block.id === toolId),
  )
  for (let i = (index < 0 ? conv.messages.length : index) - 1; i >= 0; i--) {
    const message = conv.messages[i]
    if (message.role === 'user') return message.text
  }
  return ''
}

type StepDiagramProps = Omit<ComponentProps<typeof OrchestrationDiagram>, 'conv' | 'prompt'> & {
  conversationId: string
  toolId: string
}

function StepDiagram({ conversationId, toolId, ...diagram }: StepDiagramProps) {
  const conv = useChatStore((s) => conversationById(s.conversations, conversationId))
  if (!conv) return null
  return <OrchestrationDiagram {...diagram} conv={conv} prompt={promptBefore(conv, toolId)} />
}

export const OrchestrationStep = memo(function OrchestrationStep({
  tool,
  conversationId,
  checks,
}: {
  tool: ChatToolBlock
  conversationId: string
  checks: number
}) {
  const t = useT()
  const [diagram, setDiagram] = useState(false)
  const [look, setLook] = useState<DiagramStyle>(savedStyle)
  const pickLook = (style: DiagramStyle) => {
    setLook(style)
    try {
      localStorage.setItem(STYLE_KEY, style)
    } catch {
      // Storage can be blocked; the choice still applies for this card
    }
  }
  const runId = tool.result ? (RUN_ID.exec(tool.result)?.[1] ?? null) : null
  const plannerJobs = usePlannerFeed(conversationId, runId !== null)
  const jobs = useMemo(
    () => plannerJobs.filter((job) => job.runId === runId && !job.supersededBy),
    [plannerJobs, runId],
  )
  const attempts = runId ? earlierAttempts(plannerJobs, runId) : []
  const retry = runId ? retryCandidates(jobs, plannerJobs) : []
  const tasks = Array.isArray(tool.input.tasks) ? tool.input.tasks.map(String) : []
  const label = typeof tool.input.label === 'string' ? tool.input.label : ''
  const requestedAgent = typeof tool.input.agent === 'string' ? tool.input.agent : 'codex'
  const requestedModel = typeof tool.input.model === 'string' ? tool.input.model : null
  const requestedEffort = typeof tool.input.effort === 'string' ? tool.input.effort : null
  const starting = tool.endedAt === undefined
  const workers: Worker[] =
    jobs.length > 0
      ? jobs.map((job) => ({
          key: job.id,
          job,
          agent: job.agent,
          model: job.runningModel ?? job.model ?? requestedModel,
          effort: job.effort ?? requestedEffort,
          spec: job.spec,
          phase: phaseOf(job),
        }))
      : tasks.map((spec, index) => ({
          key: `task-${index}`,
          job: null,
          agent: requestedAgent,
          model: requestedModel,
          effort: requestedEffort,
          spec,
          phase: tool.isError ? 'failed' : 'queued',
        }))
  const done = workers.filter((worker) => worker.phase === 'done').length
  const busy = starting || workers.some((w) => w.phase === 'running' || w.phase === 'queued')
  const settled = !starting && workers.length > 0 && !busy
  const agents = [...new Set(workers.map((worker) => worker.agent))]
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (!next.delete(key)) next.add(key)
      return next
    })
  const plannerIds = [chatPlannerId(conversationId)]
  const open = () => openPlannerActivity(plannerIds, `chat-${conversationId}`)
  const latest = useChatStore(
    (s) =>
      latestDelegateId(conversationById(s.conversations, conversationId)?.messages ?? []) ===
      tool.id,
  )
  const sharedOpen = useOrchestrationCard((s) => s.open[conversationId] ?? false)
  const toggleShared = useOrchestrationCard((s) => s.toggle)
  const [localOpen, setLocalOpen] = useState(false)
  const blocked = workers.some((worker) => worker.phase === 'blocked')
  const cardOpen = (latest ? sharedOpen : localOpen) || blocked
  const toggleCard = latest ? () => toggleShared(conversationId) : () => setLocalOpen((v) => !v)
  const cardAttrs = latest ? { [ORCHESTRATION_CARD_ATTR]: conversationId } : {}

  if (!cardOpen) {
    const running = workers.filter((w) => w.phase === 'running' || w.phase === 'queued').length
    return (
      <div className={`${styles.card} ${styles.collapsed}`} {...cardAttrs}>
        <button
          type="button"
          className={styles.summary}
          onClick={toggleCard}
          aria-expanded={false}
          title={t('orchestration.card.expand')}
        >
          <span className={styles.icon}>
            <Network size={14} />
          </span>
          <span className={styles.title}>{t('orchestration.badge.label')}</span>
          <span className={styles.summaryLabel}>{label}</span>
          <span className={styles.summaryStatus}>
            {workers.length > 0 ? (
              <span>{t('orchestration.card.workers', { count: workers.length })}</span>
            ) : null}
            {workers.length > 0 ? <span>·</span> : null}
            {tool.isError ? (
              <span className={styles.failed}>{t('orchestration.chat.failedToStart')}</span>
            ) : starting ? (
              <span className={styles.summaryRun}>
                <ChatSpinner size={11} />
                {t('orchestration.chat.starting')}
              </span>
            ) : busy ? (
              <span className={styles.summaryRun}>
                <ChatSpinner size={11} />
                {t('orchestration.badge.running', { count: running })}
              </span>
            ) : (
              <span className={styles.summaryDone}>
                <Check size={12} />
                {t('orchestration.card.done')}
              </span>
            )}
          </span>
          <ChevronDown size={14} className={styles.chev} />
        </button>
      </div>
    )
  }

  return (
    <div className={`${styles.card} ${styles.expandedCard}`} {...cardAttrs}>
      <div className={styles.head}>
        <span className={styles.icon}>
          {busy && !tool.isError ? <ChatSpinner /> : <Network size={14} />}
        </span>
        <span className={styles.title}>{t('orchestration.badge.label')}</span>
        {agents.length > 0 && !tool.isError ? <AgentStack agents={agents} /> : null}
        {label ? <span className={styles.runLabel}>{label}</span> : null}
        <span className={styles.headRight}>
          <span>
            {tool.isError
              ? t('orchestration.chat.failedToStart')
              : starting
                ? t('orchestration.chat.starting')
                : t('orchestration.chat.progress', { done, total: workers.length })}
          </span>
          {checks > 0 ? (
            <span className={styles.checks}>
              {t('orchestration.chat.checks', { count: checks })}
            </span>
          ) : null}
          {workers.length > 0 && !tool.isError ? (
            <button
              type="button"
              className={`${styles.headBtn} ${diagram ? styles.headBtnOn : ''}`}
              onClick={() => setDiagram((value) => !value)}
              aria-pressed={diagram}
              title={t('orchestration.chat.diagram')}
            >
              <Workflow size={12} />
              <span className={styles.headBtnText}>{t('orchestration.chat.diagram')}</span>
            </button>
          ) : null}
          {jobs.length > 0 ? (
            <button
              type="button"
              className={styles.headBtn}
              onClick={open}
              title={t('orchestration.badge.open')}
              aria-label={t('orchestration.badge.open')}
            >
              <PanelRight size={12} />
            </button>
          ) : null}
          <button
            type="button"
            className={styles.collapseBtn}
            onClick={toggleCard}
            aria-expanded
            disabled={blocked}
            title={t('orchestration.card.collapse')}
            aria-label={t('orchestration.card.collapse')}
          >
            <ChevronDown size={14} className={styles.chevOpen} />
          </button>
        </span>
      </div>
      {tool.isError && tool.result ? (
        <div className={styles.error}>{firstLine(tool.result, 200)}</div>
      ) : null}
      {!tool.isError ? (
        <EarlierAttempts
          attempts={attempts}
          nextRun={
            workers[0]
              ? t('orchestration.history.laterRun', { model: workerModelText(t, workers[0]) })
              : null
          }
        />
      ) : null}
      {!tool.isError && workers.length > 0 ? (
        <div className={styles.rows}>
          {workers.map((worker) => (
            <WorkerRow
              key={worker.key}
              worker={worker}
              expanded={expanded.has(worker.key)}
              onToggle={() => toggle(worker.key)}
            />
          ))}
        </div>
      ) : null}
      <RetryOffer conversationId={conversationId} failed={retry} />
      {diagram && !tool.isError && workers.length > 0 ? (
        <div
          className={styles.styleBar}
          role="radiogroup"
          aria-label={t('orchestration.chat.diagram')}
        >
          {DIAGRAM_STYLES.map((style) => (
            <button
              key={style}
              type="button"
              role="radio"
              aria-checked={look === style}
              className={`${styles.styleBtn} ${look === style ? styles.styleBtnOn : ''}`}
              onClick={() => pickLook(style)}
            >
              {t(`orchestration.diagram.style.${style}`)}
            </button>
          ))}
        </div>
      ) : null}
      {diagram && !tool.isError && workers.length > 0 ? (
        <StepDiagram
          conversationId={conversationId}
          toolId={tool.id}
          look={look}
          workers={workers}
          settled={settled}
          attempts={attempts}
          onOpen={(key) => setExpanded((prev) => new Set(prev).add(key))}
        />
      ) : null}
    </div>
  )
})
