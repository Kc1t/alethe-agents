import { LayoutDashboard, Rows3, Workflow } from 'lucide-react'

import { useT } from '../../../lib/i18n'
import type { OrchestrationChoice } from '../../../lib/types'
import styles from './NewTerminalModal.module.css'
import { RowSelect } from './RowSelect'

export type OrchestrationStyle = Exclude<OrchestrationChoice, 'off'>

const STYLES = {
  minimal: {
    icon: <Rows3 size={15} />,
    title: 'term.orchestrationMinimal',
    side: 'term.orchestrationMinimalSide',
    description: 'term.orchestrationMinimalDesc',
  },
  board: {
    icon: <LayoutDashboard size={15} />,
    title: 'term.orchestrationBoard',
    side: 'term.orchestrationBoardSide',
    description: 'term.orchestrationBoardDesc',
  },
} as const

type Props = {
  on: boolean
  style: OrchestrationStyle
  onToggle: () => void
  onStyle: (style: OrchestrationStyle) => void
}

/** The new-session dialog's Orchestrate switch and, once on, where its workers show. */
export function NewTerminalOrchestration({ on, style, onToggle, onStyle }: Props) {
  const t = useT()
  return (
    <>
      <div className={styles.field}>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          className={`${styles.permissionToggle} ${on ? styles.permissionToggleActive : ''}`}
          onClick={onToggle}
        >
          <span className={styles.permissionToggleIcon}>
            <Workflow size={16} />
          </span>
          <span className={styles.permissionToggleCopy}>
            <span className={styles.permissionToggleTitle}>{t('term.orchestrate')}</span>
            <span className={styles.permissionToggleDescription}>{t('term.orchestrateDesc')}</span>
          </span>
          <span className={styles.permissionToggleState}>
            {on ? t('term.orchestrateYes') : t('term.orchestrateNo')}
          </span>
        </button>
      </div>

      {on ? (
        <div className={styles.field}>
          <span className={styles.fieldLabel}>
            <span className={styles.fieldLabelText}>{t('term.orchestrationStyle')}</span>
          </span>
          <RowSelect
            field="orchestrationStyle"
            ariaLabel={t('term.orchestrationStyle')}
            value={style}
            options={(['minimal', 'board'] as const).map((value) => ({
              value,
              title: t(STYLES[value].title),
              description: t(STYLES[value].description),
              icon: STYLES[value].icon,
            }))}
            onChange={(value) => onStyle(value === 'board' ? 'board' : 'minimal')}
            icon={STYLES[style].icon}
            title={t(STYLES[style].title)}
            side={t(STYLES[style].side)}
          />
        </div>
      ) : null}
    </>
  )
}
