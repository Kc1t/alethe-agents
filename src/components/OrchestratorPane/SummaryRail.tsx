import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'

import type { TFunction } from '../../lib/i18n'
import {
  type emptyCounts,
  type OrchestratorRun,
  type PlannerGroup,
  RUN_LANE_ORDER,
} from '../../lib/orchestrator/orchestratorRuns'
import type { OrchestratorSnapshot } from '../../lib/tauri'
import type { Theme } from '../../lib/types'
import { AgentGlyph } from './AgentGlyph'
import { ATTENTION_LABEL, LANE_LABEL } from './orchestratorPane.constants'
import {
  type AttentionRow,
  laneTitle,
  opensByDefault,
  plannerKey,
} from './orchestratorPane.helpers'
import type { WorkerMenuFn } from './orchestratorPane.types'
import { RunBranch } from './RunBranch'
import styles from './SummaryRail.module.css'

export type SummaryRailProps = {
  summaryOpen: boolean
  setSummaryOpen: Dispatch<SetStateAction<boolean>>
  activeGroup: PlannerGroup | null
  counts: ReturnType<typeof emptyCounts>
  total: number
  donePercent: number
  snapshot: OrchestratorSnapshot
  runs: OrchestratorRun[]
  openRuns: Record<string, boolean>
  selectedWorkerId: string | null
  needsAttention: AttentionRow[]
  theme: Theme
  toggleRun: (id: string) => void
  reveal: (id: string) => void
  openWorkerMenu: WorkerMenuFn
  openPlanner: (key: string) => void
  t: TFunction
}

/** The collapsible side rail: the active planner's totals, its run tree and who needs attention. */
export function SummaryRail({
  summaryOpen,
  setSummaryOpen,
  activeGroup,
  counts,
  total,
  donePercent,
  snapshot,
  runs,
  openRuns,
  selectedWorkerId,
  needsAttention,
  theme,
  toggleRun,
  reveal,
  openWorkerMenu,
  openPlanner,
  t,
}: SummaryRailProps) {
  return (
    <aside className={styles.rail} data-collapsed={summaryOpen ? undefined : 'true'}>
      <button
        type="button"
        className={styles.railHead}
        title={t(summaryOpen ? 'orchestrator.summaryCollapse' : 'orchestrator.summaryExpand')}
        aria-expanded={summaryOpen}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => setSummaryOpen((open) => !open)}
      >
        <span className={styles.railHeadChevron} aria-hidden>
          {summaryOpen ? <ChevronRight size={12} /> : <ChevronLeft size={12} />}
        </span>
        <span className={styles.railHeadLabel}>{t('orchestrator.summary')}</span>
        <span className={styles.railHeadName}>
          {activeGroup?.label ?? t('orchestrator.noPlanner')}
        </span>
      </button>
      <div className={styles.railScroll} hidden={!summaryOpen}>
        <div className={styles.railSection}>
          <div className={styles.headline}>
            <b>{counts.finished}</b>
            <span>{t('orchestrator.finishedHeadline', { total })}</span>
            <u>{t('orchestrator.percent', { value: donePercent })}</u>
          </div>
          <div className={styles.kvList}>
            {RUN_LANE_ORDER.map((lane) => (
              <div
                key={lane}
                className={styles.kv}
                data-lane={lane}
                data-off={counts[lane] === 0 ? 'true' : undefined}
              >
                <em aria-hidden />
                <span>{t(LANE_LABEL[lane])}</span>
                <b>{counts[lane]}</b>
              </div>
            ))}
            <div className={styles.kv} data-lane="slots">
              <em aria-hidden />
              <span>{t('orchestrator.slots')}</span>
              <b>{`${snapshot.running}/${snapshot.concurrencyLimit}`}</b>
            </div>
          </div>
        </div>

        <div className={styles.railSection} data-tree="true">
          <div className={styles.railLabel}>
            <span>{t('orchestrator.runsLabel')}</span>
            <span className={styles.laneCount}>{runs.length}</span>
          </div>
          {runs.length === 0 && <p className={styles.railEmpty}>{t('orchestrator.noWorkers')}</p>}
          {runs.map((run) => (
            <RunBranch
              key={run.id}
              run={run}
              open={openRuns[run.id] ?? opensByDefault(run)}
              selectedId={selectedWorkerId}
              theme={theme}
              onToggle={toggleRun}
              onSelectWorker={reveal}
              onWorkerMenu={openWorkerMenu}
              t={t}
            />
          ))}
        </div>

        {needsAttention.length > 0 && (
          <div className={styles.railSection}>
            <div className={styles.railLabel}>
              <span>{t('orchestrator.attentionLabel')}</span>
            </div>
            {needsAttention.map(({ group, attention }) => (
              <button
                key={plannerKey(group)}
                type="button"
                className={styles.attention}
                title={laneTitle(attention.lane, t)}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => openPlanner(plannerKey(group))}
              >
                <AgentGlyph agent={group.agent} theme={theme} size={12} className={styles.glyph} />
                <span className={styles.attentionName}>
                  {group.label ?? t('orchestrator.noPlanner')}
                </span>
                <span className={styles.attentionValue} data-lane={attention.lane}>
                  {t(ATTENTION_LABEL[attention.lane], { count: attention.count })}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  )
}
