import { ChevronRight } from 'lucide-react'
import { useState } from 'react'

import { isLightTheme, useAppliedTheme } from '../../lib/appearance/themes'
import { firstLine } from '../../lib/chat/chatOrchestration'
import { failureReason } from '../../lib/chat/orchestrationHistory'
import { useT } from '../../lib/i18n'
import { basename } from '../../lib/platform/paths'
import type { OrchestratorActivityItem, OrchestratorJob } from '../../lib/tauri'
import { useProjectsStore } from '../../stores/projectsStore'
import { DotmCheck } from '../ui/DotmCircular2'
import { useWorkerActivity } from '../WorkerPane/useWorkerActivity'
import { ActivityFeed } from '../WorkerPane/WorkerActivity'
import { ChatMarkdown } from './ChatMarkdown'
import styles from './ChatOrchestrationWorker.module.css'
import { ChatSpinner } from './ChatSpinner'
import { ChatWorkerIcon } from './ChatWorkerIcon'
import { formatTokens } from './format'
import type { DiagramPhase, DiagramWorker } from './OrchestrationDiagram'
import { workerModelText } from './workerModel'

const SPEC_CHARS = 80
const LIVE_CHARS = 90
const NOW_CHARS = 160
const MAX_FILES = 6

type WorkerRowProps = {
  worker: DiagramWorker
  expanded: boolean
  onToggle: () => void
}

function PhaseMark({ phase }: { phase: DiagramPhase }) {
  if (phase === 'running') return <ChatSpinner size={12} />
  if (phase === 'done') return <DotmCheck size={12} color="var(--status-active)" />
  return <span className={`${styles.dot} ${styles[phase]}`} />
}

function latestLine(items: OrchestratorActivityItem[]): string {
  const last = [...items].reverse().find((item) => item.kind !== 'reasoning' && item.text.trim())
  return last?.text ?? ''
}

function touchedFiles(items: OrchestratorActivityItem[]): string[] {
  return [...new Set(items.filter((item) => item.kind === 'file').map((item) => item.text))]
}

function LiveLine({ jobId }: { jobId: string }) {
  const { items } = useWorkerActivity(jobId)
  const line = latestLine(items)
  return line ? <span className={styles.live}>{firstLine(line, LIVE_CHARS)}</span> : null
}

function jobStats(job: OrchestratorJob | null): string[] {
  if (!job) return []
  const stats: string[] = []
  if (job.seconds) stats.push(`${Math.round(job.seconds)}s`)
  const tokens = job.tokens?.total?.totalTokens
  if (tokens) stats.push(`${formatTokens(tokens)} tok`)
  if (job.costUsd) stats.push(`$${job.costUsd.toFixed(2)}`)
  return stats
}

function FullFeed({
  items,
  phase,
  spec,
}: {
  items: OrchestratorActivityItem[]
  phase: DiagramPhase
  spec: string
}) {
  const t = useT()
  const uiTheme = useProjectsStore((state) => state.preferences.uiTheme)
  const dark = !isLightTheme(useAppliedTheme(uiTheme))
  return (
    <div className={styles.feed}>
      <ActivityFeed
        items={items}
        dark={dark}
        t={t}
        lead={<p className={styles.brief}>{spec}</p>}
        empty={
          <p className={styles.empty}>
            {t(phase === 'queued' ? 'workerPane.waitingSlot' : 'workerPane.noActivity')}
          </p>
        }
      />
    </div>
  )
}

function WorkerSummary({ worker, jobId }: { worker: DiagramWorker; jobId: string }) {
  const t = useT()
  const [full, setFull] = useState(false)
  const { items } = useWorkerActivity(jobId)
  const { job, phase, spec } = worker
  const outcome = job && phase !== 'running' ? job.summary || job.outcome || '' : ''
  const now = phase === 'running' ? latestLine(items) : ''
  const files = touchedFiles(items)
  const stats = [workerModelText(t, worker), ...jobStats(job)]
  return (
    <div className={styles.detail}>
      <div className={styles.stats}>
        {stats.map((stat) => (
          <span key={stat}>{stat}</span>
        ))}
        {job?.worktree ? <span>{t('orchestration.chat.worktree')}</span> : null}
        {job?.readOnly ? <span>{t('orchestration.diagram.readOnly')}</span> : null}
      </div>
      <p className={styles.task}>{firstLine(spec, NOW_CHARS * 2)}</p>
      {now ? (
        <p className={styles.now}>
          <span className={styles.label}>{t('orchestration.chat.now')}</span>
          {firstLine(now, NOW_CHARS)}
        </p>
      ) : null}
      {phase === 'queued' && !now ? (
        <p className={styles.empty}>{t('workerPane.waitingSlot')}</p>
      ) : null}
      {files.length > 0 ? (
        <div className={styles.files}>
          <span className={styles.label}>
            {t('orchestration.chat.files', { count: files.length })}
          </span>
          {files.slice(0, MAX_FILES).map((file) => (
            <span key={file} className={styles.file} title={file}>
              {basename(file)}
            </span>
          ))}
          {files.length > MAX_FILES ? (
            <span className={styles.more}>+{files.length - MAX_FILES}</span>
          ) : null}
        </div>
      ) : null}
      {outcome ? (
        <div className={`${styles.outcome} ${phase === 'failed' ? styles.outcomeFailed : ''}`}>
          <ChatMarkdown content={outcome} />
        </div>
      ) : null}
      <button type="button" className={styles.fullBtn} onClick={() => setFull((value) => !value)}>
        {t(full ? 'orchestration.chat.hideActivity' : 'orchestration.chat.showActivity')}
      </button>
      {full ? <FullFeed items={items} phase={phase} spec={spec} /> : null}
    </div>
  )
}

export function WorkerRow({ worker, expanded, onToggle }: WorkerRowProps) {
  const t = useT()
  const { job, phase } = worker
  const outcome = job && phase !== 'running' ? job.summary || job.outcome || '' : ''
  return (
    <div className={`${styles.worker} ${expanded ? styles.workerOpen : ''}`}>
      <button type="button" className={styles.row} onClick={onToggle} aria-expanded={expanded}>
        <span className={styles.mark}>
          <PhaseMark phase={phase} />
        </span>
        <span className={styles.logo}>
          <ChatWorkerIcon agent={worker.agent} size={15} />
        </span>
        <span className={styles.spec}>{firstLine(worker.spec, SPEC_CHARS)}</span>
        {!expanded && job && phase === 'running' ? <LiveLine jobId={job.id} /> : null}
        {!expanded && outcome ? (
          <span className={styles.live}>{firstLine(outcome, LIVE_CHARS)}</span>
        ) : null}
        <span className={styles.rowRight}>
          <span className={styles.model}>{workerModelText(t, worker)}</span>
          <span className={styles[`label_${phase}`]}>
            {job && failureReason(job) === 'limit'
              ? t('orchestration.history.reason.limit')
              : t(`orchestration.chat.phase.${phase}`)}
          </span>
          {job?.seconds ? <span>{Math.round(job.seconds)}s</span> : null}
          <ChevronRight size={12} className={expanded ? styles.chevOpen : styles.chev} />
        </span>
      </button>
      {expanded && job ? <WorkerSummary worker={worker} jobId={job.id} /> : null}
      {expanded && !job ? (
        <div className={styles.detail}>
          <div className={styles.stats}>
            <span>{workerModelText(t, worker)}</span>
          </div>
          <p className={styles.task}>{worker.spec}</p>
        </div>
      ) : null}
    </div>
  )
}
