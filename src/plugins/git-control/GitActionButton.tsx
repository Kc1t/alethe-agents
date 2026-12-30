import type { ReactNode } from 'react'

import styles from './GitActionButton.module.css'

type Props = {
  label: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}

export function GitActionButton({ label, disabled, onClick, children }: Props) {
  return (
    <button
      type="button"
      className={styles.button}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation()
        onClick()
      }}
    >
      {children}
    </button>
  )
}
