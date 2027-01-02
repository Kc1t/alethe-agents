import { ArrowUpCircle } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'
import styles from './SidebarUpdate.module.css'

type Props = { compact?: boolean }

export function SidebarUpdate({ compact = false }: Props) {
  const t = useT()
  const info = useUiStore((s) => s.updateInfo)
  const openModal = useUiStore((s) => s.openModal_)
  if (info && compact) {
    return (
      <div className={styles.line} title={t('update.chipTitle', { version: info.version })}>
        <span className={styles.lineDot} aria-hidden="true" />
        <span className={styles.label}>{t('update.chipLabel')}</span>
        <span className={styles.lineVersion}>{info.version}</span>
        <button
          type="button"
          className={styles.lineInstall}
          onClick={() => openModal('updateAvailable')}
        >
          {t('update.chipInstall')}
        </button>
      </div>
    )
  }
  if (info) {
    return (
      <button
        type="button"
        className={styles.chip}
        onClick={() => openModal('updateAvailable')}
        title={t('update.chipTitle', { version: info.version })}
      >
        <ArrowUpCircle size={13} className={styles.icon} />
        <span className={styles.label}>{t('update.chipLabel')}</span>
        <span className={styles.version}>{info.version}</span>
      </button>
    )
  }

  return null
}
