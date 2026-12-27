import type { ReactNode } from 'react'

import styles from './InfoRow.module.css'

type Props = {
  icon: ReactNode
  title: string
  detail: string
  /** The detail under the title, for longer text, instead of beside it. */
  stacked?: boolean
  action?: ReactNode
}

/** One line of the setup: what it is, what it is set to, and how to change it. */
export function InfoRow({ icon, title, detail, stacked = false, action }: Props) {
  return (
    <div className={styles.row}>
      <span className={styles.icon} aria-hidden="true">
        {icon}
      </span>
      <span className={styles.copy} data-stacked={stacked || undefined}>
        <strong>{title}</strong>
        <span title={detail}>{detail}</span>
      </span>
      {action}
    </div>
  )
}

export function RowButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={styles.rowButton} onClick={onClick}>
      {children}
    </button>
  )
}

export function RowSwitch(props: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      className={styles.switch}
      onClick={props.onChange}
    >
      <i />
    </button>
  )
}
