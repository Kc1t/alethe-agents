import { Check, type LucideIcon } from 'lucide-react'

import styles from './ChoiceList.module.css'

export type Choice<T extends string> = {
  value: T
  icon: LucideIcon
  label: string
  description: string
  disabled?: boolean
  title?: string
}

type Props<T extends string> = {
  label: string
  value: T
  choices: readonly Choice<T>[]
  onChange: (value: T) => void
}

export function ChoiceList<T extends string>({ label, value, choices, onChange }: Props<T>) {
  return (
    <div className={styles.list} role="radiogroup" aria-label={label}>
      {choices.map((choice) => {
        const Icon = choice.icon
        return (
          <button
            key={choice.value}
            type="button"
            role="radio"
            aria-checked={choice.value === value}
            aria-label={choice.label}
            title={choice.title}
            disabled={choice.disabled}
            className={styles.choice}
            onClick={() => onChange(choice.value)}
          >
            <Icon size={15} className={styles.icon} aria-hidden />
            <span className={styles.label}>{choice.label}</span>
            <span className={styles.description}>{choice.description}</span>
            <Check size={14} className={styles.check} aria-hidden />
          </button>
        )
      })}
    </div>
  )
}
