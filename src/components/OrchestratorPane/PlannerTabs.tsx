import { Plus, Wrench } from 'lucide-react'

import type { TFunction } from '../../lib/i18n'
import type { PlannerGroup } from '../../lib/orchestrator/orchestratorRuns'
import type { OrchestratorShell } from '../../lib/tauri'
import type { Theme } from '../../lib/types'
import { plannerKey } from './orchestratorPane.helpers'
import { PlannerTab } from './PlannerTab'
import styles from './PlannerTabs.module.css'

type PlannerTabsProps = {
  groups: PlannerGroup[]
  shells: OrchestratorShell[]
  /** The planner on the board, or null while the tools are in its place. */
  activeKey: string | null
  showsTools: boolean
  detached: boolean
  theme: Theme
  onSelect: (key: string) => void
  onAdd: () => void
  onToggleTools: () => void
  t: TFunction
}

/** One tab for each planner and, in the main window, what they can call. */
export function PlannerTabs({
  groups,
  shells,
  activeKey,
  showsTools,
  detached,
  theme,
  onSelect,
  onAdd,
  onToggleTools,
  t,
}: PlannerTabsProps) {
  if (detached && groups.length === 0) return null
  return (
    <div className={styles.tabs} role="tablist" aria-label={t('orchestrator.plannersLabel')}>
      {groups.map((group) => (
        <PlannerTab
          key={plannerKey(group)}
          group={group}
          selected={plannerKey(group) === activeKey}
          theme={theme}
          shells={shells}
          onSelect={onSelect}
          t={t}
        />
      ))}
      {!detached && (
        <>
          <button
            type="button"
            className={styles.addPlanner}
            title={t('orchestrator.addPlannerTitle')}
            aria-label={t('orchestrator.addPlannerTitle')}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={onAdd}
          >
            <Plus size={13} />
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={showsTools}
            className={styles.tools}
            title={t('callable.title')}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={onToggleTools}
          >
            <Wrench size={13} aria-hidden />
            {t('prefs.orchestrationTab.tools')}
          </button>
        </>
      )}
    </div>
  )
}
