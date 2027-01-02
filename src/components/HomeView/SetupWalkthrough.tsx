import { ArrowRight, Check, FolderPlus, Palette, X } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'

import { useT } from '../../lib/i18n'
import { SETUP_WALKTHROUGH_STEPS, type SetupWalkthroughStep } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import styles from './SetupWalkthrough.module.css'

const ICONS: Record<SetupWalkthroughStep, ReactNode> = {
  project: <FolderPlus size={13} />,
  appearance: <Palette size={13} />,
}

const RING_RADIUS = 14
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

function ProgressRing({ done, total }: { done: number; total: number }): ReactElement {
  return (
    <span className={styles.ring} aria-hidden>
      <svg viewBox="0 0 34 34">
        <circle cx="17" cy="17" r={RING_RADIUS} className={styles.ringTrack} />
        <circle
          cx="17"
          cy="17"
          r={RING_RADIUS}
          className={styles.ringFill}
          strokeDasharray={`${(RING_LENGTH * done) / total} ${RING_LENGTH}`}
        />
      </svg>
      <span className={styles.ringLabel}>
        {done}/{total}
      </span>
    </span>
  )
}

export function SetupWalkthrough() {
  const t = useT()
  const walkthrough = useProjectsStore((s) => s.preferences.setupWalkthrough)
  const hidden = useProjectsStore((s) => s.preferences.setupWalkthroughHidden)
  const hasProject = useProjectsStore((s) => s.projects.length > 0)
  const setPreferences = useProjectsStore((s) => s.setPreferences)
  const openModal = useUiStore((s) => s.openModal_)

  const isDone = (step: SetupWalkthroughStep) =>
    step === 'project' ? walkthrough.project || hasProject : walkthrough[step]

  const doneCount = SETUP_WALKTHROUGH_STEPS.filter(isDone).length
  const total = SETUP_WALKTHROUGH_STEPS.length

  if (hidden || doneCount === total) return null

  const start = (step: SetupWalkthroughStep) => {
    if (step === 'project') openModal('newProject')
    else openModal('themePicker')
  }

  return (
    <section className={styles.card} aria-label={t('walkthrough.title')}>
      <header className={styles.header}>
        <ProgressRing done={doneCount} total={total} />
        <div className={styles.headerCopy}>
          <div className={styles.title}>{t('walkthrough.title')}</div>
          <div className={styles.progressText}>
            {t('walkthrough.remaining', { count: total - doneCount })}
          </div>
        </div>
        <button
          type="button"
          className={styles.hide}
          title={t('walkthrough.hide')}
          aria-label={t('walkthrough.hide')}
          onClick={() => setPreferences({ setupWalkthroughHidden: true })}
        >
          <X size={14} />
        </button>
      </header>

      <ul className={styles.list}>
        {SETUP_WALKTHROUGH_STEPS.map((step) => {
          const done = isDone(step)
          return (
            <li key={step}>
              <button
                type="button"
                className={styles.item}
                data-done={done ? '' : undefined}
                onClick={() => start(step)}
              >
                <span className={styles.check} aria-hidden>
                  {done ? <Check size={12} strokeWidth={2.6} /> : ICONS[step]}
                </span>
                <span className={styles.itemCopy}>
                  <span className={styles.itemTitle}>{t(`walkthrough.${step}Title`)}</span>
                  {done ? null : (
                    <span className={styles.itemDesc}>{t(`walkthrough.${step}Desc`)}</span>
                  )}
                </span>
                {done ? (
                  <span className={styles.doneTag}>{t('walkthrough.stepDone')}</span>
                ) : (
                  <ArrowRight size={14} className={styles.itemGo} />
                )}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
