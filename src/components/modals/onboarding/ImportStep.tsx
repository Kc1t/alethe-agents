import type { ReactElement } from 'react'

import { useT } from '../../../lib/i18n'
import { OTHER_APP_LABELS } from '../../../lib/onboarding/otherApps'
import styles from './ImportStep.module.css'
import { RowSwitch } from './InfoRow'
import { StepBody, StepHeader } from './OnboardingFrame'
import { setupItems } from './otherAppText'
import type { OtherApps } from './useOtherApps'

export function ImportStep({ found, chosen, onToggle }: OtherApps): ReactElement {
  const t = useT()
  const title =
    found.length === 1
      ? t('onboarding.import.title', { app: OTHER_APP_LABELS[found[0].app] })
      : t('onboarding.import.titleMany')
  return (
    <StepBody>
      <StepHeader title={title} lead={t('onboarding.import.lead')} />
      <div className={styles.apps}>
        {found.map((entry) => {
          const on = chosen.includes(entry)
          return (
            <section key={entry.app} className={styles.app} data-off={!on || undefined}>
              <header>
                <h2>{OTHER_APP_LABELS[entry.app]}</h2>
                <RowSwitch
                  label={t('onboarding.import.from', { app: OTHER_APP_LABELS[entry.app] })}
                  checked={on}
                  onChange={() => onToggle(entry.app)}
                />
              </header>
              <dl>
                {setupItems(t, entry).map(({ name, value }) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )
        })}
      </div>
    </StepBody>
  )
}
