import { Bot, Network, Workflow } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { openPlannerActivity } from '../../hooks/usePlannerJobs'
import { DIAGRAM_STYLES, type DiagramStyle } from '../../lib/chatOrchestration'
import { useT } from '../../lib/i18n'
import type { OrchestratorJob } from '../../lib/tauri'
import type { ChatConversation, ChatToolBlock } from '../../lib/types'
import { chatPlannerId } from '../../stores/chatStore'
import {
  retainOrchestratorFeed,
  useOrchestratorFeedStore,
} from '../../stores/orchestratorFeedStore'
import { DotmCircular2 } from '../ui/dotm-circular-2'
import { useWorkerActivity } from '../WorkerPane/useWorkerActivity'
import { ChatAgentIcon } from './ChatAgentIcon'
import styles from './ChatOrchestration.module.css'
import { type DiagramPhase, type DiagramWorker, OrchestrationDiagram } from './OrchestrationDiagram'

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

function firstLine(text: string, max: number): string {
  const line = text.trim().split('\n')[0] ?? ''
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

function useRunJobs(conversationId: string, runId: string | null): OrchestratorJob[] {
  useEffect(() => (runId ? retainOrchestratorFeed() : undefined), [runId])
  const snapshot = useOrchestratorFeedStore((s) => s.snapshot)
  return useMemo(() => {
    if (!runId) return []
    const planner = chatPlannerId(conversationId)
    return (snapshot?.jobs ?? []).filter(
      (job) => job.runId === runId && job.plannerId === planner && !job.supersededBy,
    )
  }, [snapshot, runId, conversationId])
}

function WorkerIcon({ agent }: { agent: string }) {
  return agent === 'claude' || agent === 'codex' ? (
    <ChatAgentIcon agent={agent} size={13} />
  ) : (
    <Bot size={13} />
  )
}

function LiveLine({ jobId }: { jobId: string }) {
  const { items } = useWorkerActivity(jobId)
  const last = [...items].reverse().find((item) => item.kind !== 'reasoning' && item.text.trim())
  return last ? <span className={styles.live}>{firstLine(last.text, 90)}</span> : null
}

function WorkerRow({ worker, onOpen }: { worker: Worker; onOpen: () => void }) {
  const t = useT()
  const { job, phase } = worker
  const outcome = job && phase !== 'running' ? job.summary || job.outcome || '' : ''
  return (
    <button type="button" className={styles.row} onClick={onOpen}>
      <span className={`${styles.dot} ${styles[phase]}`} />
      <WorkerIcon agent={worker.agent} />
      <span className={styles.spec}>{firstLine(worker.spec, 80)}</span>
      {job && phase === 'running' ? <LiveLine jobId={job.id} /> : null}
      {outcome ? <span className={styles.live}>{firstLine(outcome, 90)}</span> : null}
      <span className={styles.rowRight}>
        {job?.worktree ? (
          <span className={styles.tag}>{t('orchestration.chat.worktree')}</span>
        ) : null}
        <span className={styles[`label_${phase}`]}>{t(`orchestration.chat.phase.${phase}`)}</span>
        {job?.seconds ? <span>{Math.round(job.seconds)}s</span> : null}
      </span>
    </button>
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

export function OrchestrationStep({
  tool,
  conv,
  checks,
}: {
  tool: ChatToolBlock
  conv: ChatConversation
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
  const jobs = useRunJobs(conv.id, runId)
  const tasks = Array.isArray(tool.input.tasks) ? tool.input.tasks.map(String) : []
  const label = typeof tool.input.label === 'string' ? tool.input.label : ''
  const requestedAgent = typeof tool.input.agent === 'string' ? tool.input.agent : 'codex'
  const starting = tool.endedAt === undefined
  const workers: Worker[] =
    jobs.length > 0
      ? jobs.map((job) => ({
          key: job.id,
          job,
          agent: job.agent,
          spec: job.spec,
          phase: phaseOf(job),
        }))
      : tasks.map((spec, index) => ({
          key: `task-${index}`,
          job: null,
          agent: requestedAgent,
          spec,
          phase: tool.isError ? 'failed' : 'queued',
        }))
  const done = workers.filter((worker) => worker.phase === 'done').length
  const busy = starting || workers.some((w) => w.phase === 'running' || w.phase === 'queued')
  const settled = !starting && workers.length > 0 && !busy
  const plannerIds = [chatPlannerId(conv.id)]
  const open = () => openPlannerActivity(plannerIds, `chat-${conv.id}`)

  return (
    <div className={styles.card}>
      <div className={styles.head}>
        <span className={styles.icon}>
          {busy && !tool.isError ? (
            <DotmCircular2 size={13} dotSize={2} cellPadding={1} speed={1.2} bloom />
          ) : (
            <Network size={14} />
          )}
        </span>
        <span className={styles.title}>{t('orchestration.badge.label')}</span>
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
            <button type="button" className={styles.headBtn} onClick={open}>
              {t('orchestration.badge.open')}
            </button>
          ) : null}
        </span>
      </div>
      {tool.isError && tool.result ? (
        <div className={styles.error}>{firstLine(tool.result, 200)}</div>
      ) : null}
      {!tool.isError && workers.length > 0 ? (
        <div className={styles.rows}>
          {workers.map((worker) => (
            <WorkerRow key={worker.key} worker={worker} onOpen={open} />
          ))}
        </div>
      ) : null}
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
        <OrchestrationDiagram
          look={look}
          workers={workers}
          conv={conv}
          prompt={promptBefore(conv, tool.id)}
          settled={settled}
          onOpen={open}
        />
      ) : null}
    </div>
  )
}
