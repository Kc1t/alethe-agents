import type { ReactElement } from 'react'

import { useUiStall } from '../../hooks/useUiStall'
import { useT } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'
import styles from './TitleBar.module.css'

const MEGABYTE = 1_000_000
const KILOBYTE = 1_000

function formatOutputRate(charsPerSecond: number): string {
  return charsPerSecond >= MEGABYTE
    ? `${(charsPerSecond / MEGABYTE).toFixed(1)} MB`
    : `${Math.round(charsPerSecond / KILOBYTE)} KB`
}

/** Says when the interface stopped answering, and whether a terminal flooding it was the cause. */
export function UiStallPill(): ReactElement | null {
  const stall = useUiStall()
  const openModal = useUiStore((s) => s.openModal_)
  const t = useT()
  if (!stall) return null
  const seconds = (stall.durationMs / 1000).toFixed(1)
  const title = stall.flooding
    ? t('ui.titlebar.stallFlooding', {
        seconds,
        terminal: stall.flooding.label,
        rate: formatOutputRate(stall.flooding.charsPerSecond),
      })
    : t('ui.titlebar.stallMachine', { seconds })
  return (
    <button
      type="button"
      className={`${styles.ramPill} ${styles.ramPressureMedium}`}
      title={title}
      aria-label={title}
      onClick={() => openModal('memoryAnalytics')}
    >
      {t('ui.titlebar.stallPill', { seconds })}
    </button>
  )
}
