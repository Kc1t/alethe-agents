import { ListOrdered } from 'lucide-react'

import { useT } from '../../../../lib/i18n'
import { isOrchestrationStrategy } from './orchestration.constants'
import styles from './PreviewPlaybooks.module.css'
import { usePlaybookPicks } from './usePlaybookPicks'

type Props = {
  onOpenPlaybook?: (key: string) => void
}

export function PreviewPlaybooks({ onOpenPlaybook }: Props) {
  const t = useT()
  const { picks, status } = usePlaybookPicks()
  const strategyName = (runner: string) =>
    isOrchestrationStrategy(runner) ? t(`prefs.orchestrationSkillStrategy.${runner}`) : runner
  const title = t('prefs.orchestrationPreviewPlaybooks')

  return (
    <section className={styles.block} aria-label={title}>
      <div className={styles.heading}>
        <h4>{title}</h4>
        <p>{t('prefs.orchestrationPreviewPlaybooksHint')}</p>
      </div>
      {status === 'ready' && picks.length > 0 ? (
        <ul className={styles.list}>
          {picks.map((pick) => (
            <li key={pick.key}>
              <button
                type="button"
                className={styles.pick}
                disabled={!onOpenPlaybook}
                aria-label={t('prefs.orchestrationPreviewPlaybookOpen', { name: pick.name })}
                onClick={() => onOpenPlaybook?.(pick.key)}
              >
                <ListOrdered size={15} className={styles.icon} aria-hidden />
                <span className={styles.name}>{pick.name}</span>
                <span className={styles.when}>{pick.when}</span>
                <span className={styles.runners}>
                  {pick.runners.length > 0
                    ? pick.runners.map(strategyName).join(' · ')
                    : t('prefs.orchestrationPreviewLeadOnly')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.state}>
          {status === 'loading'
            ? t('prefs.orchestrationPreviewPlaybooksLoading')
            : status === 'failed'
              ? t('prefs.orchestrationPreviewPlaybooksFailed')
              : t('prefs.orchestrationPreviewPlaybooksEmpty')}
        </p>
      )}
    </section>
  )
}
