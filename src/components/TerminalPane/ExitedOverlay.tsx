import { RefreshCw } from 'lucide-react'

import { useT } from '../../lib/i18n'
import styles from './ExitedOverlay.module.css'

/** Covers a pane whose process ended, with a restart (or resume, when parked) button. */
export function ExitedOverlay({
  ptyParked,
  resumePending,
  onRestart,
}: {
  ptyParked: boolean
  resumePending: boolean
  onRestart: () => Promise<boolean>
}) {
  const t = useT()
  return (
    <div className={styles.exitedOverlay}>
      <RefreshCw size={24} style={{ opacity: 0.5 }} />
      <span className={styles.exitedLabel}>
        {ptyParked ? t('ui.terminal.parked') : t('ui.terminal.processEnded')}
      </span>
      <button
        type="button"
        className={styles.restartBtn}
        onClick={() => void onRestart()}
        disabled={resumePending}
        aria-busy={resumePending}
      >
        {resumePending
          ? t('ui.terminal.resuming')
          : ptyParked
            ? t('ui.terminal.resume')
            : t('ui.terminal.restart')}
      </button>
    </div>
  )
}
