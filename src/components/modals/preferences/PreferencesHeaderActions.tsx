import * as Dialog from '@radix-ui/react-dialog'
import { Maximize2, Minimize2, X } from 'lucide-react'

import { useT } from '../../../lib/i18n'
import styles from './PreferencesHeaderActions.module.css'
import type { PreferencesWindowSize } from './usePreferencesWindowSize'

type Props = {
  windowSize: PreferencesWindowSize
}

export function PreferencesHeaderActions({ windowSize }: Props): React.JSX.Element {
  const t = useT()
  const { expanded, toggle, label } = windowSize

  return (
    <div className={styles.headerActions}>
      <button
        type="button"
        className={`${styles.button} ${styles.sizeToggle}`}
        aria-label={label}
        title={label}
        onClick={toggle}
      >
        {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
      </button>
      <Dialog.Close asChild>
        <button type="button" className={styles.button} aria-label={t('common.close')}>
          <X size={18} />
        </button>
      </Dialog.Close>
    </div>
  )
}
