import { Newspaper, X } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'
import styles from './WorkspaceTabStrip.module.css'

/** The tab of the What's new page. It is not saved with the workspace tabs. */
export function WhatsNewTab() {
  const t = useT()
  const open = useUiStore((s) => s.whatsNewOpen)
  const active = useUiStore((s) => s.activeView === 'whatsNew')
  const openWhatsNew = useUiStore((s) => s.openWhatsNew)
  const closeWhatsNew = useUiStore((s) => s.closeWhatsNew)
  if (!open) return null
  return (
    <div
      className={`${styles.groupTab} ${active ? styles.groupTabActive : ''}`}
      onAuxClick={(event) => {
        if (event.button === 1) closeWhatsNew()
      }}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        className={styles.groupTabMain}
        onClick={openWhatsNew}
      >
        <Newspaper size={14} className={styles.groupTabIconSvg} />
        <span className={styles.groupTabName}>{t('whatsNew.page.tab')}</span>
      </button>
      <button
        type="button"
        className={styles.groupTabClose}
        onClick={closeWhatsNew}
        aria-label={t('whatsNew.page.close')}
        title={t('whatsNew.page.close')}
      >
        <X size={11} />
      </button>
    </div>
  )
}
