import { ChevronDown, ChevronRight } from 'lucide-react'

import { useLiveSeconds } from '../../hooks/useLiveSeconds'
import type { TFunction } from '../../lib/i18n'
import { LANE_OF, type OrchestratorRun } from '../../lib/orchestrator/orchestratorRuns'
import type { OrchestratorJob } from '../../lib/tauri'
import type { Theme } from '../../lib/types'
import { Collapse } from '../ui/Collapse'
import { AgentGlyph } from './AgentGlyph'
import { formatElapsed, statusTitle } from './nodeFormat'
import { CLOCK_STATUSES, LANE_LABEL } from './orchestratorPane.constants'
import { laneTitle } from './orchestratorPane.helpers'
import type { WorkerMenuFn } from './orchestratorPane.types'
import styles from './RunBranch.module.css'

type RailRowProps = {
  job: OrchestratorJob
  depth: number
  selected: boolean
  theme: Theme
  onSelect: (id: string) => void
  onContextMenu: WorkerMenuFn
  t: TFunction
}

function RailRow({ job, depth, selected, theme, onSelect, onContextMenu, t }: RailRowProps) {
  const elapsed = formatElapsed(useLiveSeconds(job.seconds, CLOCK_STATUSES.has(job.status)))
  const lane = LANE_OF[job.status]
  // A blocked worker's clock is still running, but the state is what the row has to report.
  const value = lane === 'blocked' ? t(LANE_LABEL.blocked) : (elapsed ?? t(LANE_LABEL[lane]))
  return (
    <button
      type="button"
      className={styles.railRow}
      style={{ paddingLeft: 8 + depth * 14 }}
      data-status={job.status}
      data-selected={selected ? 'true' : undefined}
      title={statusTitle(job.status, t) ?? t('orchestrator.selectWorker')}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={() => onSelect(job.id)}
      onContextMenu={(event) => onContextMenu(event, job.id)}
    >
      <span className={styles.dot} aria-hidden />
      <AgentGlyph agent={job.agent} theme={theme} size={12} className={styles.glyph} />
      <span className={styles.railName}>{job.id}</span>
      <span className={styles.railValue}>{value}</span>
    </button>
  )
}

type RunBranchProps = {
  run: OrchestratorRun
  open: boolean
  selectedId: string | null
  theme: Theme
  onToggle: (id: string) => void
  onSelectWorker: (id: string) => void
  onWorkerMenu: WorkerMenuFn
  t: TFunction
}

export function RunBranch({
  run,
  open,
  selectedId,
  theme,
  onToggle,
  onSelectWorker,
  onWorkerMenu,
  t,
}: RunBranchProps) {
  return (
    <div className={styles.branch}>
      <button
        type="button"
        className={styles.branchRow}
        style={{ paddingLeft: 8 }}
        data-lane={run.state}
        data-open={open ? 'true' : undefined}
        title={laneTitle(run.state, t) ?? t('orchestrator.selectRun')}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => onToggle(run.id)}
      >
        {open ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
        <span className={styles.dot} aria-hidden />
        <span className={styles.branchName}>{run.label}</span>
        <span className={styles.branchCount}>{run.jobs.length}</span>
        <span className={styles.railValue}>{t(LANE_LABEL[run.state])}</span>
      </button>
      <Collapse open={open}>
        {run.jobs.map((job) => (
          <RailRow
            key={job.id}
            job={job}
            depth={1}
            selected={job.id === selectedId}
            theme={theme}
            onSelect={onSelectWorker}
            onContextMenu={onWorkerMenu}
            t={t}
          />
        ))}
      </Collapse>
    </div>
  )
}
