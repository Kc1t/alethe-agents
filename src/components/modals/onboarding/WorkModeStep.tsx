import { ArrowRightLeft, MessagesSquare, SquareTerminal } from 'lucide-react'

import { useT } from '../../../lib/i18n'
import styles from './WorkModeStep.module.css'

export type WorkMode = 'terminals' | 'chat'

export function WorkModeStep({
  value,
  onChange,
}: {
  value: WorkMode
  onChange: (mode: WorkMode) => void
}) {
  const t = useT()
  const modes = [
    {
      id: 'terminals' as const,
      icon: <SquareTerminal size={18} />,
      title: t('onboarding.workMode.terminals'),
      description: t('onboarding.workMode.terminalsDesc'),
    },
    {
      id: 'chat' as const,
      icon: <MessagesSquare size={18} />,
      title: t('onboarding.workMode.chat'),
      description: t('onboarding.workMode.chatDesc'),
    },
  ]

  return (
    <div className={styles.step}>
      <div className={styles.cards} role="radiogroup" aria-label={t('onboarding.workMode.title')}>
        {modes.map((mode) => (
          <button
            key={mode.id}
            type="button"
            role="radio"
            aria-checked={value === mode.id}
            className={styles.card}
            data-active={value === mode.id}
            onClick={() => onChange(mode.id)}
          >
            <span className={styles.icon}>{mode.icon}</span>
            <span className={styles.title}>{mode.title}</span>
            <span className={styles.desc}>{mode.description}</span>
          </button>
        ))}
      </div>
      <div className={styles.bridge}>
        <ArrowRightLeft size={14} />
        <span>{t('onboarding.workMode.bridge')}</span>
      </div>
    </div>
  )
}
