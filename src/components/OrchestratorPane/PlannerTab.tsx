import type { TFunction } from '../../lib/i18n'
import { attentionOf, type PlannerGroup } from '../../lib/orchestrator/orchestratorRuns'
import { plannerTabActivity } from '../../lib/orchestrator/orchestratorShells'
import type { OrchestratorShell } from '../../lib/tauri'
import type { Theme } from '../../lib/types'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { AgentGlyph } from './AgentGlyph'
import { ATTENTION_LABEL } from './orchestratorPane.constants'
import { plannerKey } from './orchestratorPane.helpers'
import styles from './PlannerTab.module.css'

type PlannerTabProps = {
  group: PlannerGroup
  selected: boolean
  theme: Theme
  shells: OrchestratorShell[]
  onSelect: (key: string) => void
  t: TFunction
}

export function PlannerTab({ group, selected, theme, shells, onSelect, t }: PlannerTabProps) {
  const name = group.label ?? t('orchestrator.noPlanner')
  // Liveness of the planner's own terminal - never derived from its jobs, which can all be
  // finished (or there may be none at all) while the terminal itself is still very much connected.
  const terminalAlive = useTerminalsStore((state) =>
    group.id !== null ? (state.byPtyId[group.id]?.alive ?? false) : false,
  )
  const { count, live } = plannerTabActivity(group.jobs.length, shells, group.id, terminalAlive)
  const title = group.label
    ? live
      ? group.agent
        ? t('orchestrator.plannerTitle', { label: group.label, agent: group.agent })
        : group.label
      : t('orchestrator.plannerGone')
    : t('orchestrator.noPlannerTitle')
  const alert = selected ? null : attentionOf(group.counts)

  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      className={styles.tab}
      data-state={group.state}
      data-live={live ? 'true' : 'false'}
      data-selected={selected ? 'true' : undefined}
      title={title}
      aria-label={title}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={() => onSelect(plannerKey(group))}
    >
      <AgentGlyph agent={group.agent} theme={theme} size={13} className={styles.glyph} />
      <span className={styles.dot} aria-hidden />
      <span className={styles.tabName}>{name}</span>
      {alert ? (
        <span className={styles.tabAlert} data-lane={alert.lane}>
          {t(ATTENTION_LABEL[alert.lane], { count: alert.count })}
        </span>
      ) : count > 0 ? (
        <span className={styles.tabCount}>{count}</span>
      ) : null}
    </button>
  )
}
