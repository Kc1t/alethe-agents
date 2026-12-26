import { Check } from 'lucide-react'
import type { ReactNode } from 'react'

import { useT } from '../../../lib/i18n'
import {
  ONBOARDING_GOALS,
  type OnboardingGoal,
  type RoutedAgents,
} from '../../../lib/onboarding/goals'
import { GoalPicture } from './GoalPicture'
import styles from './GoalsStep.module.css'
import { StepBody, StepHeader } from './OnboardingFrame'

type Props = {
  title: string
  goals: readonly OnboardingGoal[]
  agents: RoutedAgents
  onToggle: (goal: OnboardingGoal) => void
  /** Shown between the title and the cards. */
  children?: ReactNode
}

export function GoalsStep({ title, goals, agents, onToggle, children }: Props) {
  const t = useT()
  return (
    <StepBody>
      <StepHeader title={title} lead={t('onboarding.goals.lead')} />
      {children}
      <div className={styles.cards}>
        {ONBOARDING_GOALS.map((goal) => (
          <button
            key={goal}
            type="button"
            role="checkbox"
            aria-checked={goals.includes(goal)}
            data-goal={goal}
            className={styles.card}
            onClick={() => onToggle(goal)}
          >
            <GoalPicture goal={goal} agents={agents} />
            <span className={styles.text}>
              <span className={styles.copy}>
                <strong>{t(`onboarding.goals.${goal}`)}</strong>
                <span>{t(`onboarding.goals.${goal}Desc`)}</span>
              </span>
              <span className={styles.tick} aria-hidden="true">
                <Check size={15} strokeWidth={3} />
              </span>
            </span>
          </button>
        ))}
      </div>
    </StepBody>
  )
}
