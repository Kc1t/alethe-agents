import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'

import { useT } from '../../lib/i18n'
import styles from './SidebarRowLead.module.css'

// The row around it needs data-sidebar-row, so hovering the row turns the icon into the toggle
export function RowLead({
  collapsed,
  onToggle,
  children,
}: {
  collapsed?: boolean
  onToggle?: () => void
  children: ReactNode
}) {
  const t = useT()
  return (
    <span className={styles.lead}>
      <span className={`${styles.icon} ${onToggle ? styles.iconToggles : ''}`}>{children}</span>
      {onToggle ? (
        <button
          type="button"
          className={styles.toggle}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            onToggle()
          }}
          aria-label={collapsed ? t('ui.sidebar.expand') : t('ui.sidebar.collapse')}
          aria-expanded={!collapsed}
        >
          <ChevronRight size={13} className={collapsed ? undefined : styles.open} />
        </button>
      ) : null}
    </span>
  )
}

export function RowCount({ count }: { count: number }) {
  return <span className={styles.count}>{count}</span>
}
