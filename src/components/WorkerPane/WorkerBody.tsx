import { Check, ChevronDown, ChevronRight, Circle, CircleX, LoaderCircle } from 'lucide-react'
import { type ReactNode, useState } from 'react'

import type { TFunction } from '../../lib/i18n'
import type { planProgress, PlanStep, PlanStepState } from '../../lib/orchestrator/workersOnScreen'
import type { OrchestratorActivityItem } from '../../lib/tauri'
import { diffLineClass } from '../OrchestratorPane/nodeFormat'
import { ActivityFeed } from './WorkerActivity'
import styles from './WorkerBody.module.css'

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

export type WorkerBodyProps = {
  view: 'activity' | 'diff'
  showFeed: boolean
  diffLoading: boolean
  diff: string | null
  plan: ReturnType<typeof planProgress>
  feedItems: OrchestratorActivityItem[]
  dark: boolean
  briefBlock: ReactNode
  empty: ReactNode
  t: TFunction
}

/** The worker's main area: its diff, or its plan above the live activity feed. */
export function WorkerBody({
  view,
  showFeed,
  diffLoading,
  diff,
  plan,
  feedItems,
  dark,
  briefBlock,
  empty,
  t,
}: WorkerBodyProps) {
  return (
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
  )
}
