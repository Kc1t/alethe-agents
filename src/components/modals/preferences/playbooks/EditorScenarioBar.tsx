import { type MessageKey, useT } from '../../../../lib/i18n'
import {
  BUDGETS,
  CHECKS,
  ON_BOTH_CRITICAL,
  SPENT_STEPS,
  type TaskId,
  TASKS,
} from '../../../../lib/playbooks/catalog'
import { formatUsd } from '../../../../lib/playbooks/prices'
import { bothCriticalNow, type PlaybooksState } from '../../../../lib/playbooks/state'
import styles from './EditorScenarioBar.module.css'
import { Select } from './fields'
import { CHECK_KEYS, taskLabel } from './inspectorLabels'
import playbooksStyles from './Playbooks.module.css'

const BUDGET_KEYS: Record<string, MessageKey> = {
  ok: 'playbooks.budget.ok',
  low: 'playbooks.budget.low',
}
const BOTH_KEYS: Record<string, MessageKey> = {
  ask: 'playbooks.both.ask',
  'run-cheapest': 'playbooks.both.runCheapest',
  block: 'playbooks.both.block',
}

type EditorScenarioBarProps = {
  s: PlaybooksState
  t: ReturnType<typeof useT>
  scenario: (apply: () => void) => void
  allLow: boolean
}

/** What-if controls over the canvas: task, checks, budget, spend and the all-low policy. */
export function EditorScenarioBar({ s, t, scenario, allLow }: EditorScenarioBarProps) {
  return (
    <div className={playbooksStyles.scenarioBar}>
      <label className={styles.scenarioItem}>
        <span>{t('playbooks.scenarioTask')}</span>
        <Select
          className={playbooksStyles.scenarioSelect}
          value={s.task}
          ariaLabel={t('playbooks.scenarioTask')}
          options={(Object.keys(TASKS) as TaskId[]).map((task) => ({
            value: task,
            label: taskLabel(t, task),
          }))}
          onChange={(value) =>
            scenario(() => {
              s.task = value as TaskId
            })
          }
        />
      </label>
      <span className={styles.divider} />
      <label className={styles.scenarioItem}>
        <span>{t('playbooks.scenarioChecks')}</span>
        <Select
          className={playbooksStyles.scenarioSelect}
          value={s.checks}
          ariaLabel={t('playbooks.scenarioChecks')}
          options={CHECKS.map((check) => ({ value: check, label: t(CHECK_KEYS[check]) }))}
          onChange={(value) =>
            scenario(() => {
              s.checks = value as PlaybooksState['checks']
            })
          }
        />
      </label>
      <span className={styles.divider} />
      <label className={styles.scenarioItem}>
        <span>{t('playbooks.scenarioBudget')}</span>
        <Select
          className={playbooksStyles.scenarioSelect}
          value={s.budget}
          ariaLabel={t('playbooks.scenarioBudget')}
          options={BUDGETS.map((budget) => ({
            value: budget,
            label: t(BUDGET_KEYS[budget]),
          }))}
          onChange={(value) =>
            scenario(() => {
              s.budget = value as PlaybooksState['budget']
            })
          }
        />
      </label>
      <span className={styles.divider} />
      <label className={styles.scenarioItem}>
        <span>{t('playbooks.scenarioSpent')}</span>
        <Select
          className={playbooksStyles.scenarioSelect}
          value={String(s.spent)}
          ariaLabel={t('playbooks.scenarioSpent')}
          options={SPENT_STEPS.map((amount) => ({
            value: String(amount),
            label: formatUsd(amount),
          }))}
          onChange={(value) =>
            scenario(() => {
              s.spent = Number(value)
            })
          }
        />
      </label>
      {allLow ? (
        <>
          <span className={styles.divider} />
          <label className={styles.scenarioItem}>
            <span>{t('playbooks.scenarioAllLow')}</span>
            <Select
              className={playbooksStyles.scenarioSelect}
              value={bothCriticalNow(s)}
              ariaLabel={t('playbooks.scenarioAllLow')}
              options={ON_BOTH_CRITICAL.map((value) => ({
                value,
                label: t(BOTH_KEYS[value]),
              }))}
              onChange={(value) =>
                scenario(() => {
                  s.simBothCritical = value
                })
              }
            />
          </label>
        </>
      ) : null}
    </div>
  )
}
